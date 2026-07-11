const jwt = require('jsonwebtoken');

const JWT_SECRET = process.env.JWT_SECRET || 'IYTE_Oyunculari26_27';

/**
 * Middleware to authenticate JWT token and populate req.user
 */
function authenticateToken(req, res, next) {
    if (!JWT_SECRET) {
        console.error('❌ Error: JWT_SECRET environment variable is missing.');
        return res.status(500).json({ error: 'JWT_SECRET tanımlanmamış. Sunucu hatası.' });
    }

    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1]; // Authorization: Bearer <token>

    if (!token) {
        return res.status(401).json({ error: 'Oturum açmanız gerekiyor. Yetkisiz istek.' });
    }

    jwt.verify(token, JWT_SECRET, (err, user) => {
        if (err) {
            return res.status(403).json({ error: 'Oturum süresi dolmuş veya geçersiz token. Lütfen tekrar giriş yapın.' });
        }
        req.user = user;
        next();
    });
}

/**
 * Generates a JWT token for the admin
 */
function generateToken(userPayload) {
    if (!JWT_SECRET) {
        throw new Error('❌ JWT_SECRET environment variable is missing.');
    }
    return jwt.sign(userPayload, JWT_SECRET, { expiresIn: '7d' }); // 7 Days validity
}

module.exports = {
    authenticateToken,
    generateToken
};
