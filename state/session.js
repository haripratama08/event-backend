const sanitizeUserName = (raw) => {
    if (!raw || typeof raw !== 'string') return 'GUEST';
    const clean = raw.trim()
        .replace(/[^a-zA-Z0-9_-]/g, '_')
        .replace(/_+/g, '_')
        .replace(/^_+|_+$/g, '')
        .toUpperCase();
    return clean.substring(0, 15) || 'GUEST';
};

const parseSessionId = (sessionId) => {
    if (!sessionId || typeof sessionId !== 'string') return { userName: 'GUEST' };
    const parts = sessionId.split('_');
    if (parts.length >= 5) {
        const ymd = parts[1];
        const time = parts[2];
        const userName = parts.slice(3, parts.length - 1).join('_');
        return { ymd, time, userName };
    } else if (parts.length === 4) {
        return { ymd: parts[1], time: parts[2], userName: 'GUEST' };
    }
    return { userName: 'GUEST' };
};

module.exports = {
    sanitizeUserName,
    parseSessionId,
    generateSessionId: (userNameInput) => {
        const now = new Date();
        const ymd = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(n => String(n).padStart(2, '0')).join('');
        const time = now.toTimeString().slice(0, 8).replace(/:/g, '');
        const random = require('crypto').randomBytes(8).toString('hex');
        const namePart = sanitizeUserName(userNameInput);
        return `EVT_${ymd}_${time}_${namePart}_${random}`;
    }
};
