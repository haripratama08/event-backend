const { execFile } = require('child_process');
const os = require('os');
const fs = require('fs-extra');
const config = require('../config/config');
const logger = require('./logger');

const isWindows = os.platform() === 'win32';

function run(command, args, options = {}) {
    return new Promise((resolve, reject) => {
        execFile(command, args, { timeout: 10000, windowsHide: true, ...options }, (error, stdout) => {
            if (error) return reject(error);
            resolve(stdout.trim());
        });
    });
}

async function requireUsbPrinter() {
    const preferredName = config.PRINTER_NAME;
    let printers;
    if (isWindows) {
        const script = [
            "$ErrorActionPreference = 'Stop'",
            'Get-Printer | Select-Object Name, PortName, PrinterStatus | ConvertTo-Json -Compress'
        ].join('\n');
        const output = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script]);
        const rows = output ? JSON.parse(output) : [];
        const allPrinters = Array.isArray(rows) ? rows : [rows];
        const namedPrinter = allPrinters.find(printer => printer.Name === preferredName);
        if (namedPrinter && !/^USB\d+$/i.test(namedPrinter.PortName || '')) {
            throw new Error(`Printer EVENT ${preferredName} memakai port ${namedPrinter.PortName}, bukan USB.`);
        }
        if (namedPrinter &&
            /Offline|Error|NotAvailable/i.test(String(namedPrinter.PrinterStatus || ''))) {
            throw new Error(`Printer EVENT ${preferredName} sedang tidak siap (${namedPrinter.PrinterStatus}).`);
        }
        printers = allPrinters.filter(printer => /^USB\d+$/i.test(printer.PortName || '') &&
            !/Offline|Error|NotAvailable/i.test(String(printer.PrinterStatus || '')));
    } else {
        const output = await run('lpstat', ['-v']);
        printers = output.split(/\r?\n/).map(line => {
            const match = line.match(/^device for (.+?):\s*(usb:\/\/.*)$/i);
            return match && { Name: match[1] };
        }).filter(Boolean);
    }

    const preferred = printers.find(printer => printer.Name === preferredName);
    if (preferred) return preferred.Name;
    if (printers.length === 1) return printers[0].Name;
    if (printers.length === 0) {
        throw new Error('Tidak ada printer USB yang aktif. Periksa kabel USB, daya printer, dan driver.');
    }
    throw new Error(`Ada beberapa printer USB (${printers.map(printer => printer.Name).join(', ')}). Atur PRINTER_NAME untuk memilih printer EVENT.`);
}

/**
 * Memeriksa status ketersediaan printer.
 */
async function checkPrinterStatus() {
    if (process.env.NODE_ENV === 'test' || process.env.MOCK_PRINTER === 'true') {
        return { ok: true, message: 'Printer Test Mock Ready' };
    }

    try {
        const printer = await requireUsbPrinter();
        return { ok: true, message: `Printer USB siap: ${printer}` };
    } catch (error) {
        return { ok: false, error: error.message };
    }
}

/**
 * Mengirim berkas gambar ke antrean printer.
 */
async function printCollage(filePath, copies = 1) {
    const numCopies = Math.max(1, Number(copies) || 1);
    logger.info('print_job_dispatched', { file: filePath, copies: numCopies, platform: os.platform() });

    if (!fs.existsSync(filePath)) {
        throw new Error(`File cetak tidak ditemukan: ${filePath}`);
    }

    if (process.env.NODE_ENV === 'test' || process.env.MOCK_PRINTER === 'true') {
        logger.info('print_simulated', { copies: numCopies, file: filePath });
        return { ok: true, simulated: true, copies: numCopies };
    }

    const printerQueue = await requireUsbPrinter();

    if (isWindows) {
        return new Promise((resolve, reject) => {
            const script = [
                "$ErrorActionPreference = 'Stop'",
                'Add-Type -AssemblyName System.Drawing',
                '$image = [System.Drawing.Image]::FromFile($env:PHOTOBOX_FILE)',
                '$document = New-Object System.Drawing.Printing.PrintDocument',
                '$document.PrinterSettings.PrinterName = $env:PHOTOBOX_PRINTER',
                'if (-not $document.PrinterSettings.IsValid) { throw "Printer tidak tersedia" }',
                '$document.PrinterSettings.Copies = [int]$env:PHOTOBOX_COPIES',
                '$document.DefaultPageSettings.Landscape = $false',
                "$paper = $document.PrinterSettings.PaperSizes | Where-Object { $_.Width -eq 400 -and $_.Height -eq 600 } | Select-Object -First 1",
                'if (-not $paper) { throw "Printer tidak menyediakan ukuran kertas 4x6 inci" }',
                '$document.DefaultPageSettings.PaperSize = $paper',
                '$document.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins(0, 0, 0, 0)',
                '$handler = [System.Drawing.Printing.PrintPageEventHandler] {',
                '    param($sender, $event)',
                '    $bounds = $event.MarginBounds',
                '    $ratio = [Math]::Min($bounds.Width / $image.Width, $bounds.Height / $image.Height)',
                '    $width = [int]($image.Width * $ratio)',
                '    $height = [int]($image.Height * $ratio)',
                '    $x = $bounds.X + [int](($bounds.Width - $width) / 2)',
                '    $y = $bounds.Y + [int](($bounds.Height - $height) / 2)',
                '    $event.Graphics.DrawImage($image, $x, $y, $width, $height)',
                '}',
                '$document.add_PrintPage($handler)',
                'try { $document.Print() } finally { $document.Dispose(); $image.Dispose() }'
            ].join('\n');
            execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
                env: { ...process.env, PHOTOBOX_FILE: filePath, PHOTOBOX_COPIES: String(numCopies), PHOTOBOX_PRINTER: printerQueue },
                windowsHide: true,
                timeout: 30000
            }, error => {
                if (error) return reject(error);
                resolve({ ok: true, platform: 'windows', copies: numCopies });
            });
        });
    }

    // Pada Linux, gunakan CUPS lp
    return new Promise((resolve, reject) => {
        const media = config.PRINTER_MEDIA;
        const mediaType = config.PRINTER_MEDIA_TYPE;
        const lpArgs = [
            '-d', printerQueue,
            '-n', String(numCopies),
            '-o', `PageSize=${media}`,
            '-o', `MediaType=${mediaType}`,
            '-o', 'fit-to-page',
            filePath
        ];

        execFile('lp', lpArgs, { timeout: 20000 }, (error, stdout) => {
            if (error) {
                logger.error('cups_print_failed', { error: error.message });
                return reject(error);
            }
            logger.info('cups_print_success', { output: stdout.trim(), copies: numCopies });
            resolve({ ok: true, platform: 'linux', stdout: stdout.trim() });
        });
    });
}

module.exports = {
    checkPrinterStatus,
    printCollage
};
