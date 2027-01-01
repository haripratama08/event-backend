const path = require('path');
const fs = require('fs-extra');
const QRCode = require('qrcode');
const config = require('../config/config');
const session = require('../state/session');
const { renderCollage, printResult } = require('../controllers/printController');
const { generateSessionGif } = require('../services/gifService');
const cameraService = require('../services/cameraService');
const networkService = require('../services/networkService');
const logger = require('../services/logger');

const runPreflight = async () => {
    const checks = {};

    // 1. API
    checks.api = { ok: true, detail: `Port ${config.PORT} Aktif (${config.HOST})` };

    // 2. Storage
    try {
        fs.ensureDirSync(config.BASE_PHOTO_FOLDER);
        checks.storage = { ok: true, detail: 'Penyimpanan Foto Siap' };
    } catch (e) {
        checks.storage = { ok: false, detail: `Penyimpanan Error: ${e.message}` };
    }

    // 3. Frames
    try {
        const frameFiles = fs.readdirSync(config.FRAMES_FOLDER).filter(f => /\.(png|jpe?g)$/i.test(f));
        checks.frames = { ok: frameFiles.length > 0, detail: `${frameFiles.length} Template Frame Terdeteksi` };
    } catch (e) {
        checks.frames = { ok: false, detail: 'Folder Frame Tidak Terbaca' };
    }

    // 6. Camera
    try {
        const camStatus = await cameraService.getCameraStatus();
        checks.camera = {
            ok: camStatus.ok,
            detail: camStatus.ok
                ? (camStatus.model || 'Kamera Siap')
                : (camStatus.error || 'Kamera Tidak Terhubung')
        };
    } catch (e) {
        checks.camera = { ok: false, detail: `Kamera Error: ${e.message}` };
    }

    checks.network = { ok: true, detail: networkService.resolvePublicBaseUrl() };
    // Portal is checked again before QR generation; temporary network trouble
    // must not prevent a local camera session from starting.
    const allOk = Object.entries(checks).every(([name, check]) => name === 'network' || check.ok);
    return {
        ok: allOk,
        checks,
        checked_at: new Date().toISOString()
    };
};

module.exports = function (io) {
    const sessions = new Map();
    const printTickets = new Map();
    let cameraOwner = null;
    cameraService.initDigiCamWatcher(() => cameraOwner);

    io.on('connection', (socket) => {
        let current = null;

        function releaseCamera() {
            if (cameraOwner?.socket === socket) {
                cameraOwner = null;
                cameraService.stopLiveView();
            }
        }

        function beginSession(data) {
            try {
                const name = typeof data === 'string' ? data : data?.userName || data?.name;
                const key = data?.key || require('crypto').randomUUID();
                if (typeof key !== 'string' || key.length < 16 || key.length > 128) {
                    throw new Error('Kunci sesi tidak valid');
                }
                let entry = sessions.get(key);
                if (!entry) {
                    const sessionId = session.generateSessionId(name);
                    fs.ensureDirSync(path.join(config.BASE_PHOTO_FOLDER, sessionId));
                    entry = { key, sessionId };
                    sessions.set(key, entry);
                    logger.info('session_started', { sessionId });
                }
                if (current && current !== entry) {
                    releaseCamera();
                    if (current.socket === socket) sessions.delete(current.key);
                }
                if (entry.socket && entry.socket !== socket && cameraOwner === entry) {
                    cameraService.stopLiveView();
                    cameraOwner = null;
                }
                clearTimeout(entry.cleanup);
                entry.socket = socket;
                current = entry;
                socket.emit('session-started', { sessionId: entry.sessionId });
            } catch (error) {
                socket.emit('session-error', { error: error.message });
            }
        }

        function requireSession(data) {
            if (!current || current.socket !== socket || (data?.key && data.key !== current.key)) {
                throw new Error('Sesi foto tidak aktif');
            }
            return current;
        }

        logger.info('client_connected', { id: socket.id });

        socket.on('get-frames', () => {
            try {
                const frames = fs.readJsonSync(config.FRAMES_DATA_FILE);
                socket.emit('frames-list', frames.filter((frame) =>
                    frame.name === 'Deaa & Ilham' || frame.name === 'Deaa & Ilham - Lace'
                ).map((frame) => ({
                    ...frame,
                    asset_path: `http://127.0.0.1:${config.PORT}/frames/${encodeURIComponent(path.basename(frame.asset_path))}`
                })));
            } catch (error) {
                logger.warn('frames_data_load_failed', { error: error.message });
                socket.emit('frames-list', []);
            }
        });

        // Kirim status awal kamera ke client saat terhubung
        cameraService.getCameraStatus()
            .then((camStatus) => socket.emit('camera-status', camStatus))
            .catch(() => {});

        // 1. Preflight check
        socket.on('preflight-check', async (data) => {
            const requestId = data?.requestId;
            try {
                const result = await runPreflight();
                socket.emit('preflight-result', { ...result, requestId });
                if (!result.ok) logger.warn('preflight_failed', result.checks);
            } catch (error) {
                logger.error('preflight_error', { error: error.message });
                socket.emit('preflight-result', { ok: false, requestId });
            }
        });

        // 1.1 Status kamera manual request
        socket.on('camera-status-request', async () => {
            const camStatus = await cameraService.getCameraStatus();
            socket.emit('camera-status', camStatus);
        });

        socket.on('start-new-session', beginSession);
        socket.on('end-session', key => {
            if (current?.key !== key || current.socket !== socket) return;
            releaseCamera();
            sessions.delete(key);
            current = null;
        });
        socket.on('set-active-user', name => {
            if (!current || current.finished) beginSession(name);
        });

        socket.on('start-liveview', () => {
            if (!current || current.socket !== socket) return;
            if (cameraOwner && cameraOwner !== current) return;
            cameraOwner = current;
            cameraService.startLiveView(socket);
        });

        socket.on('stop-liveview', () => {
            if (cameraOwner?.socket === socket) cameraService.stopLiveView();
        });

        // 4.1 Kontrol Kamera Hardware (digiCamControl / Windows)
        socket.on('auto-focus', async () => {
            const res = await cameraService.triggerAutoFocus();
            socket.emit('auto-focus-result', res);
        });

        socket.on('set-iso', async (val) => {
            const isoVal = (val && typeof val === 'object') ? val.value : val;
            const res = await cameraService.setIso(isoVal);
            socket.emit('set-iso-result', res);
        });

        socket.on('set-shutter', async (val) => {
            const shutterVal = (val && typeof val === 'object') ? val.value : val;
            const res = await cameraService.setShutterSpeed(shutterVal);
            socket.emit('set-shutter-result', res);
        });

        socket.on('set-mirror', async (isMirror) => {
            const mirrorVal = (typeof isMirror === 'boolean') ? isMirror : (isMirror === 'true' || isMirror === 1);
            const res = await cameraService.setMirror(mirrorVal);
            socket.emit('set-mirror-result', res);
        });

        // 5. Capture Photo
        socket.on('take-photo', async (data) => {
            try {
                const entry = requireSession(data);
                if (cameraOwner && cameraOwner !== entry) throw new Error('Kamera sedang digunakan');
                cameraOwner = entry;
                const activeFolder = entry.sessionId;
                const userFolderPath = path.join(config.BASE_PHOTO_FOLDER, activeFolder);
                const savedFile = await cameraService.capturePhoto(userFolderPath);

                const fileName = path.basename(savedFile);
                if (current !== entry) return;
                const baseUrl = networkService.resolvePublicBaseUrl();
                const photoUrl = `${baseUrl}/photos/${encodeURIComponent(activeFolder)}/${encodeURIComponent(fileName)}`;

                const payload = {
                    requestId: data?.requestId,
                    filename: fileName,
                    url: photoUrl,
                    localPath: savedFile
                };

                // Kirim event photo-taken dan photo-ready (kompatibilitas penuh Flutter UI)
                socket.emit('photo-taken', payload);
                socket.emit('photo-ready', payload);
            } catch (err) {
                logger.error('take_photo_failed', { error: err.message });
                socket.emit('photo-error', { requestId: data?.requestId, error: err.message });
            }
        });

        // 6. Finish Session & Process Results (QR Code generation)
        socket.on('send-results', async (data) => {
            try {
                let {
                    frameName,
                    photos = [],
                    generateGif = true,
                    mergedImageBase64
                } = data;

                const entry = requireSession(data);
                const activeFolder = entry.sessionId;
                releaseCamera();
                const userFolderPath = path.join(config.BASE_PHOTO_FOLDER, activeFolder);
                fs.ensureDirSync(userFolderPath);

                photos = photos.map(photo => {
                    const file = /^https?:\/\//i.test(photo)
                        ? path.join(config.BASE_PHOTO_FOLDER, decodeURIComponent(new URL(photo).pathname.replace(/^\/photos\//, '')))
                        : path.resolve(userFolderPath, photo);
                    if (path.dirname(file) !== userFolderPath || !/\.(jpe?g|png)$/i.test(file) || !fs.existsSync(file)) {
                        throw new Error('Foto tidak tersedia dalam sesi ini');
                    }
                    return file;
                });
                const baseUrl = await networkService.checkPortal();
                const localNetwork = networkService.getTunnelType() === 'local_ip';
                logger.info('processing_event_session', {
                    sessionId: activeFolder,
                    frame: frameName,
                    photosCount: photos.length
                });

                // Reuse the same render when a client retries after losing its connection.
                const signature = JSON.stringify([frameName, photos, generateGif]);
                if (!entry.render || entry.signature !== signature || mergedImageBase64) {
                    entry.signature = signature;
                    entry.render = renderCollage({ mergedImageBase64, frameName, photos, userFolderPath })
                        .then(async finalCollagePath => ({
                            finalCollagePath,
                            gifPath: generateGif && config.GIF_ENABLED
                                ? await generateSessionGif(photos, userFolderPath) : null
                        }));
                    const job = entry.render;
                    job.catch(() => {
                        if (entry.render === job) entry.render = null;
                    });
                }
                const { finalCollagePath, gifPath } = await entry.render;
                const downloadUrl = baseUrl + '/d/' + encodeURIComponent(activeFolder);
                const qrCodeDataUrl = await QRCode.toDataURL(downloadUrl, {
                    width: 480,
                    margin: 2,
                    color: {
                        dark: '#000000',
                        light: '#FFFFFF'
                    }
                });

                const collageUrl = `${baseUrl}/photos/${encodeURIComponent(activeFolder)}/${encodeURIComponent(path.basename(finalCollagePath))}`;
                const gifUrl = gifPath ? `${baseUrl}/photos/${encodeURIComponent(activeFolder)}/${encodeURIComponent(path.basename(gifPath))}` : null;

                // The capture screen ends its session when the QR screen opens.
                if (!entry.printToken) {
                    entry.printToken = require('crypto').randomUUID();
                    const ticket = { file: finalCollagePath, busy: false, lastRequest: null };
                    printTickets.set(entry.printToken, ticket);
                    ticket.cleanup = setTimeout(() => printTickets.delete(entry.printToken), 24 * 3600000);
                    ticket.cleanup.unref();
                }
                const resultPayload = {
                    printToken: entry.printToken,
                    ok: true,
                    requestId: data.requestId,
                    sessionId: activeFolder,
                    downloadUrl,
                    localNetwork,
                    qrCodeDataUrl,
                    collageUrl,
                    gifUrl,
                    printCopies: 0,
                    printStatus: 'SKIPPED'
                };

                logger.info('session_results_ready', { sessionId: activeFolder, downloadUrl });

                // Kirim hasil ke Flutter UI
                entry.finished = true;
                socket.emit('session-results-ready', resultPayload);
                socket.emit('session-ready', resultPayload);

            } catch (fatalError) {
                logger.error('session_processing_fatal', { error: fatalError.message, stack: fatalError.stack });
                socket.emit('session-error', { requestId: data?.requestId, error: fatalError.message });
            }
        });

        socket.on('close-result', token => {
            clearTimeout(printTickets.get(token)?.cleanup);
            printTickets.delete(token);
        });

        socket.on('print-result', async (data, reply) => {
            if (typeof reply !== 'function') return;
            const { token, copies, requestId } = data || {};
            const ticket = printTickets.get(token);
            const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(socket.handshake.address);
            if (!local || socket.handshake.headers['x-forwarded-for'] || !ticket ||
                !Number.isInteger(copies) || copies < 1 || copies > 10 ||
                !Number.isSafeInteger(requestId) || ticket.busy || requestId <= ticket.lastRequest) {
                return reply({ ok: false });
            }
            ticket.busy = true;
            ticket.lastRequest = requestId;
            try {
                reply(await printResult(ticket.file, copies));
            } catch (error) {
                logger.error('manual_print_failed', { error: error.message });
                reply({ ok: false, error: error.message });
            } finally {
                ticket.busy = false;
            }
        });

        socket.on('disconnect', () => {
            releaseCamera();
            if (current?.socket === socket) {
                const entry = current;
                entry.cleanup = setTimeout(() => sessions.delete(entry.key), 3600000);
                entry.cleanup.unref();
            }
            logger.info('client_disconnected', { id: socket.id });
        });
    });
};
