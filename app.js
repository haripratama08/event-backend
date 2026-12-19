const express = require('express');
const cors = require('cors');
const http = require('http');
const path = require('path');
const fs = require('fs-extra');

const config = require('./config/config');
const networkService = require('./services/networkService');
const cameraService = require('./services/cameraService');
const downloadController = require('./controllers/downloadController');
const socketHandler = require('./sockets/socketHandler');
const logger = require('./services/logger');

const app = express();
const server = http.createServer(app);

// Inisialisasi Socket.IO
const io = require('socket.io')(server, {
    cors: { origin: '*' },
    maxHttpBufferSize: 1e8
});

// Pastikan folder runtime ada
fs.ensureDirSync(config.BASE_PHOTO_FOLDER);
fs.ensureDirSync(config.FRAMES_FOLDER);

// Middleware
app.use(cors());
app.use(express.json({ limit: '10mb' }));

// Otomatis bypass halaman warning interstitial ngrok free untuk seluruh endpoint
app.use((req, res, next) => {
    res.setHeader('ngrok-skip-browser-warning', 'true');
    next();
});

// Static Assets
app.use('/photos', express.static(config.BASE_PHOTO_FOLDER));
app.use('/frames', express.static(config.FRAMES_FOLDER));
app.use('/download-assets', express.static(path.join(__dirname, 'public')));

// Root info
app.get('/', (req, res) => {
    res.json({
        name: 'Diceritakita',
        version: '1.0.0',
        publicBaseUrl: networkService.resolvePublicBaseUrl(),
        localIp: networkService.getLocalIpAddress(),
        port: config.PORT
    });
});

// Portal Unduh Tamu (Scan QR Code)
app.get('/d/:sessionId', downloadController.renderDownloadPage);
app.get('/api/session/:sessionId/details', downloadController.getSessionDetails);
app.get('/api/session/:sessionId/zip', downloadController.downloadZip);
app.get('/api/session/:sessionId/download/:filename', downloadController.downloadFile);

app.get('/api/system/portal', (req, res) => {
    res.set('Cache-Control', 'no-store').json({ instanceId: networkService.instanceId });
});

// Info Jaringan & Status
app.get('/api/system/network-info', async (req, res) => {
    await networkService.refreshTunnelUrl();
    const publicUrl = networkService.resolvePublicBaseUrl();
    res.json({
        localIp: networkService.getLocalIpAddress(),
        publicBaseUrl: publicUrl,
        isTunnel: networkService.isTunnelActive(),
        tunnelType: networkService.getTunnelType(),
        port: config.PORT
    });
});

app.get('/api/system/camera-status', async (req, res) => {
    try {
        const status = await cameraService.getCameraStatus();
        res.json(status);
    } catch (err) {
        res.status(500).json({ ok: false, error: err.message });
    }
});

app.get('/preview-frame', (req, res) => {
    cameraService.getSinglePreviewFrame(res);
});


socketHandler(io);

if (require.main === module) {
    server.listen(config.PORT, config.HOST, () => {
        const publicUrl = networkService.resolvePublicBaseUrl();
        const activeDriver = cameraService.resolveDriver();
        console.log(`====================================================`);
        console.log(`🎉 DICERITAKITA API BERHASIL AKTIF!`);
        console.log(`📡 Port Lokal : http://${config.HOST}:${config.PORT}`);
        console.log(`🌐 Base URL   : ${publicUrl}`);
        console.log(`📸 Simpan Foto: ${config.BASE_PHOTO_FOLDER}`);
        console.log(`🖼️ Folder Frame: ${config.FRAMES_FOLDER}`);
        console.log(`📷 Driver Kamera: ${activeDriver.toUpperCase()} (${activeDriver === 'digicam' ? config.DIGICAM_URL : 'Native'})`);
        console.log(`====================================================`);
        logger.info('server_started', { port: config.PORT, publicUrl, cameraDriver: activeDriver });
    });
}

module.exports = { app, server };
