const { execFile } = require('child_process');
const os = require('os');
const path = require('path');
const fs = require('fs-extra');
const config = require('../config/config');
const logger = require('./logger');

const isWindows = os.platform() === 'win32';

function findIrfanView() {
    const candidates = [
        process.env.IRFANVIEW_PATH,
        process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'IrfanView', 'i_view64.exe'),
        process.env['ProgramFiles(x86)'] && path.join(process.env['ProgramFiles(x86)'], 'IrfanView', 'i_view32.exe'),
        process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'IrfanView', 'i_view32.exe')
    ].filter(Boolean);
    const executable = candidates.find(candidate => fs.existsSync(candidate));
    if (!executable) {
        throw new Error('IrfanView tidak ditemukan. Atur IRFANVIEW_PATH di API/.env ke lokasi i_view64.exe atau i_view32.exe.');
    }
    return executable;
}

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
    throw new Error(`Printer ${preferredName} tidak ditemukan pada port USB yang siap. Periksa kabel USB, daya printer, driver, dan nama antrean.`);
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
        const executable = findIrfanView();
        for (let i = 0; i < numCopies; i++) {
            await run(executable, [filePath, `/print=${printerQueue}`], { timeout: 60000 });
        }
        logger.info('irfanview_print_success', { file: filePath, printer: printerQueue, copies: numCopies });
        return { ok: true, platform: 'windows', printer: printerQueue, copies: numCopies };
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
