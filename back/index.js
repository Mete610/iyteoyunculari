require('dotenv').config();
const express = require('express');
const cors = require('cors');
const multer = require('multer');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { Resend } = require('resend');

const { db, initializeDatabase } = require('./db');
const { uploadToImgBB } = require('./imgbb');
const { authenticateToken, generateToken } = require('./auth');

const app = express();
const resend = new Resend(process.env.RESEND_API_KEY);
const TARGET_EMAIL = process.env.TARGET_EMAIL;
const PORT = process.env.PORT || 3001;

// Initialize Database on Startup
initializeDatabase().catch(err => {
    console.error('Failed to initialize database:', err);
});

// ==========================================
// 🔒 GÜVENLİK MİDDLEWARE'LERİ
// ==========================================

// Helmet - HTTP güvenlik başlıkları
app.use(helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" }
}));

// CORS - Sadece izin verilen originler
const allowedOrigins = [
    'http://localhost:5173',
    'http://localhost:5174',
    'http://localhost:3000',
    'https://iyteoyunculari.com',
    'https://www.iyteoyunculari.com',
    process.env.FRONTEND_URL // Render environment variable
].filter(Boolean); // Remove undefined/null values

app.use(cors({
    origin: function (origin, callback) {
        // Allow requests with no origin (mobile apps, Postman, etc.)
        if (!origin) return callback(null, true);

        // Vercel preview/production domainlerine izin ver
        if (origin.endsWith('.vercel.app')) {
            return callback(null, true);
        }

        if (allowedOrigins.includes(origin)) {
            return callback(null, true);
        }

        console.log('Blocked by CORS:', origin); // Debug log
        return callback(new Error('CORS policy violation'), false);
    },
    credentials: true
}));

// Rate Limiters
const generalLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 dakika
    max: 200, // IP başına 200 istek
    message: { error: 'Çok fazla istek gönderdiniz. Lütfen 15 dakika bekleyin.' },
    standardHeaders: true,
    legacyHeaders: false,
});

// E-posta formları için daha sıkı limit (spam koruması)
const emailLimiter = rateLimit({
    windowMs: 60 * 60 * 1000, // 1 saat
    max: 10, // IP başına saatte 10 e-posta
    message: { error: 'Çok fazla form gönderdiniz. Lütfen 1 saat sonra tekrar deneyin.' },
    standardHeaders: true,
    legacyHeaders: false,
});

// Festival başvurusu için limit
const festivalLimiter = rateLimit({
    windowMs: 24 * 60 * 60 * 1000, // 24 saat
    max: 10, // IP başına günde 10 başvuru
    message: { error: 'Günlük başvuru limitine ulaştınız. Lütfen yarın tekrar deneyin.' },
    standardHeaders: true,
    legacyHeaders: false,
});

// Genel rate limiter
app.use('/api/', generalLimiter);

// Body parser
app.use(express.json({ limit: '10mb' }));

// ==========================================
// 🛡️ YARDIMCI FONKSİYONLAR
// ==========================================

// XSS temizleme fonksiyonu
const sanitizeHtml = (str) => {
    if (!str) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#x27;');
};

// E-posta validasyonu
const isValidEmail = (email) => {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    return emailRegex.test(email);
};

// Multer config - memory storage for handling uploads
const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 100 * 1024 * 1024 }, // Allowed up to 100MB
    fileFilter: (req, file, cb) => {
        const allowedTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'application/pdf'];
        if (allowedTypes.includes(file.mimetype)) {
            cb(null, true);
        } else {
            cb(new Error('Desteklenmeyen dosya türü. Sadece JPEG, PNG, GIF, WebP ve PDF kabul edilir.'), false);
        }
    }
});

// ==========================================
// 📡 API ENDPOINTS
// ==========================================

// Health check (Keep-Alive for API and DB)
app.get('/api/health', async (req, res) => {
    try {
        // Query settings to verify db connectivity
        const result = await db.execute("SELECT key FROM settings LIMIT 1");

        res.json({
            status: 'ok',
            database: 'connected',
            timestamp: new Date().toISOString()
        });
    } catch (error) {
        console.error('Health Check Error:', error);
        res.status(500).json({
            status: 'error',
            message: error.message,
            timestamp: new Date().toISOString()
        });
    }
});

// Admin Login
app.post('/api/auth/login', async (req, res) => {
    try {
        const { email, password } = req.body;
        const adminEmail = process.env.ADMIN_EMAIL;
        const adminPassword = process.env.ADMIN_PASSWORD;

        if (!adminEmail || !adminPassword) {
            console.error('❌ Error: ADMIN_EMAIL or ADMIN_PASSWORD not configured in production environment.');
            return res.status(500).json({ error: 'Sunucu giriş konfigürasyonu eksik.' });
        }

        if (email === adminEmail && password === adminPassword) {
            const token = generateToken({ email: adminEmail });
            return res.json({ success: true, token });
        } else {
            return res.status(401).json({ error: 'Giriş başarısız. Lütfen bilgilerinizi kontrol edin.' });
        }
    } catch (err) {
        console.error('Login error:', err);
        res.status(500).json({ error: 'Sunucu hatası.' });
    }
});

// Verify token validity
app.get('/api/auth/verify', authenticateToken, (req, res) => {
    res.json({ success: true, user: req.user });
});

// Get Plays (Public)
app.get('/api/plays', async (req, res) => {
    try {
        const result = await db.execute("SELECT * FROM plays ORDER BY id ASC");
        res.json({ success: true, data: result.rows });
    } catch (err) {
        console.error('Get plays error:', err);
        res.status(500).json({ error: 'Oyun verileri yüklenirken hata oluştu.' });
    }
});

// Create Play (Admin Only)
app.post('/api/plays', authenticateToken, async (req, res) => {
    try {
        const { title, play_date, image_url, short_description, long_description, status, director, youtube_id } = req.body;

        if (!title || !play_date || !image_url || !short_description || !long_description || !status || !director) {
            return res.status(400).json({ error: 'Lütfen tüm zorunlu alanları doldurun.' });
        }

        await db.execute({
            sql: `INSERT INTO plays (title, play_date, image_url, short_description, long_description, status, director, youtube_id)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            args: [title, play_date, image_url, short_description, long_description, status, director, youtube_id || '']
        });

        res.json({ success: true, message: 'Oyun başarıyla eklendi!' });
    } catch (err) {
        console.error('Create play error:', err);
        res.status(500).json({ error: 'Oyun eklenirken veritabanı hatası oluştu.' });
    }
});

// Update Play (Admin Only)
app.put('/api/plays/:id', authenticateToken, async (req, res) => {
    try {
        const { id } = req.params;
        const { title, play_date, image_url, short_description, long_description, status, director, youtube_id } = req.body;

        if (!title || !play_date || !image_url || !short_description || !long_description || !status || !director) {
            return res.status(400).json({ error: 'Lütfen tüm zorunlu alanları doldurun.' });
        }

        await db.execute({
            sql: `UPDATE plays
                  SET title = ?, play_date = ?, image_url = ?, short_description = ?, long_description = ?, status = ?, director = ?, youtube_id = ?
                  WHERE id = ?`,
            args: [title, play_date, image_url, short_description, long_description, status, director, youtube_id || '', id]
        });

        res.json({ success: true, message: 'Oyun başarıyla güncellendi!' });
    } catch (err) {
        console.error('Update play error:', err);
        res.status(500).json({ error: 'Oyun güncellenirken veritabanı hatası oluştu.' });
    }
});

// Delete Play (Admin Only)
app.delete('/api/plays/:id', authenticateToken, async (req, res) => {
    try {
        const { id } = req.params;
        await db.execute({
            sql: "DELETE FROM plays WHERE id = ?",
            args: [id]
        });
        res.json({ success: true, message: 'Oyun başarıyla silindi!' });
    } catch (err) {
        console.error('Delete play error:', err);
        res.status(500).json({ error: 'Oyun silinirken veritabanı hatası oluştu.' });
    }
});

// Upload Poster/Image directly (Admin Only to prevent abuse)
app.post('/api/upload', authenticateToken, upload.single('image'), async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ error: 'Dosya yüklenmedi.' });
        }

        const imageUrl = await uploadToImgBB(req.file.buffer, req.file.originalname);
        res.json({ success: true, url: imageUrl });
    } catch (err) {
        console.error('Upload handler error:', err);
        res.status(500).json({ error: 'Görsel yüklenemedi: ' + err.message });
    }
});

// Get Settings (Public)
app.get('/api/settings', async (req, res) => {
    try {
        const result = await db.execute("SELECT * FROM settings");
        // Convert array of rows back to key-value object
        const settingsMap = {};
        result.rows.forEach(row => {
            let parsedVal = row.value;
            if (parsedVal === 'true') parsedVal = true;
            if (parsedVal === 'false') parsedVal = false;
            settingsMap[row.key] = parsedVal;
        });
        res.json({ success: true, data: settingsMap });
    } catch (err) {
        console.error('Get settings error:', err);
        res.status(500).json({ error: 'Ayarlar yüklenirken hata oluştu.' });
    }
});

// Update/Insert Setting (Admin Only)
app.post('/api/settings', authenticateToken, async (req, res) => {
    try {
        const { key, value } = req.body;
        if (!key) {
            return res.status(400).json({ error: 'Key alanı zorunludur.' });
        }

        const strValue = String(value);

        await db.execute({
            sql: `INSERT INTO settings (key, value) VALUES (?, ?)
                  ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
            args: [key, strValue]
        });

        res.json({ success: true, message: 'Ayar başarıyla güncellendi!' });
    } catch (err) {
        console.error('Update settings error:', err);
        res.status(500).json({ error: 'Ayar güncellenirken veritabanı hatası oluştu.' });
    }
});

// Get Members (Admin Only)
app.get('/api/members', authenticateToken, async (req, res) => {
    try {
        const result = await db.execute("SELECT * FROM members ORDER BY id DESC");
        res.json({ success: true, data: result.rows });
    } catch (err) {
        console.error('Get members error:', err);
        res.status(500).json({ error: 'Üye listesi çekilirken hata oluştu.' });
    }
});

// Join Community & DB Save (Public)
app.post('/api/join', async (req, res) => {
    try {
        const { fullName, studentId, phone, email } = req.body;

        // Validation
        if (!fullName || !studentId || !email) {
            return res.status(400).json({ error: 'Zorunlu alanlar eksik.' });
        }

        if (!isValidEmail(email)) {
            return res.status(400).json({ error: 'Geçerli bir e-posta adresi girin.' });
        }

        // Save to Database
        await db.execute({
            sql: `INSERT INTO members (full_name, student_id, phone, email, created_at)
                  VALUES (?, ?, ?, ?, ?)`,
            args: [fullName, studentId, phone || '', email, new Date().toISOString()]
        });

        res.json({ success: true, message: 'Aramıza hoş geldin! Başvurun başarıyla kaydedildi.' });
    } catch (err) {
        console.error('Join DB error:', err);
        res.status(500).json({ error: 'Başvuru kaydedilirken veritabanı hatası oluştu.' });
    }
});

// İletişim Formu (rate limited)
app.post('/api/contact', emailLimiter, async (req, res) => {
    try {
        const { name, email, message } = req.body;

        // Validation
        if (!name || !email || !message) {
            return res.status(400).json({ error: 'Tüm alanlar zorunludur.' });
        }

        if (!isValidEmail(email)) {
            return res.status(400).json({ error: 'Geçerli bir e-posta adresi girin.' });
        }

        if (name.length > 100 || email.length > 100 || message.length > 5000) {
            return res.status(400).json({ error: 'Alan uzunlukları sınırı aşıyor.' });
        }

        // XSS temizleme
        const safeName = sanitizeHtml(name);
        const safeEmail = sanitizeHtml(email);
        const safeMessage = sanitizeHtml(message);

        const { data, error } = await resend.emails.send({
            from: 'İYTE Oyuncuları <onboarding@resend.dev>',
            to: TARGET_EMAIL,
            subject: `🎭 Yeni İletişim Mesajı: ${safeName}`,
            html: `
                <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
                    <h2 style="color: #dc2626; border-bottom: 2px solid #dc2626; padding-bottom: 10px;">
                        🎭 Yeni İletişim Mesajı
                    </h2>
                    <table style="width: 100%; border-collapse: collapse;">
                        <tr>
                            <td style="padding: 10px; border-bottom: 1px solid #eee; font-weight: bold;">İsim:</td>
                            <td style="padding: 10px; border-bottom: 1px solid #eee;">${safeName}</td>
                        </tr>
                        <tr>
                            <td style="padding: 10px; border-bottom: 1px solid #eee; font-weight: bold;">E-posta:</td>
                            <td style="padding: 10px; border-bottom: 1px solid #eee;">${safeEmail}</td>
                        </tr>
                    </table>
                    <div style="margin-top: 20px; padding: 15px; background: #f3f4f6; border-radius: 8px;">
                        <strong>Mesaj:</strong>
                        <p style="margin-top: 10px; white-space: pre-wrap;">${safeMessage}</p>
                    </div>
                    <p style="margin-top: 20px; color: #666; font-size: 12px;">
                        Bu mesaj iyteoyunculari.com iletişim formundan gönderilmiştir.
                    </p>
                </div>
            `
        });

        if (error) {
            console.error('Resend error:', error);
            return res.status(500).json({ error: 'E-posta gönderilemedi.' });
        }

        res.json({ success: true, message: 'Mesajınız başarıyla gönderildi!' });
    } catch (err) {
        console.error('Contact error:', err);
        res.status(500).json({ error: 'Sunucu hatası.' });
    }
});

// Festival Başvuru Formu (rate limited + file upload)
app.post('/api/festival-application', festivalLimiter, upload.single('poster'), async (req, res) => {
    try {
        const data = JSON.parse(req.body.formData || '{}');
        let posterUrl = null;

        // Temel validation
        if (!data.university || !data.groupName || !data.email || !data.playName) {
            return res.status(400).json({ error: 'Zorunlu alanlar eksik.' });
        }

        if (!isValidEmail(data.email)) {
            return res.status(400).json({ error: 'Geçerli bir e-posta adresi girin.' });
        }

        // Upload poster to ImgBB if provided
        if (req.file) {
            try {
                posterUrl = await uploadToImgBB(req.file.buffer, req.file.originalname);
            } catch (uploadError) {
                console.error('ImgBB poster upload error:', uploadError);
            }
        }

        // XSS temizleme (tüm alanlar için)
        const safeData = {};
        for (const [key, value] of Object.entries(data)) {
            if (typeof value === 'string') {
                safeData[key] = sanitizeHtml(value);
            } else if (Array.isArray(value)) {
                safeData[key] = value.map(v => sanitizeHtml(v));
            } else {
                safeData[key] = value;
            }
        }

        // HTML formatında detaylı başvuru maili
        const htmlContent = `
            <div style="font-family: Arial, sans-serif; max-width: 700px; margin: 0 auto;">
                <h1 style="color: #dc2626; border-bottom: 3px solid #dc2626; padding-bottom: 15px;">
                    🎭 Yeni Festival Başvurusu
                </h1>
                
                <h2 style="color: #333; margin-top: 25px;">📌 Genel Bilgiler</h2>
                <table style="width: 100%; border-collapse: collapse; margin-bottom: 20px;">
                    <tr style="background: #f9fafb;">
                        <td style="padding: 12px; border: 1px solid #e5e7eb; font-weight: bold; width: 40%;">Üniversite</td>
                        <td style="padding: 12px; border: 1px solid #e5e7eb;">${safeData.university || '-'}</td>
                    </tr>
                    <tr>
                        <td style="padding: 12px; border: 1px solid #e5e7eb; font-weight: bold;">Topluluk Adı</td>
                        <td style="padding: 12px; border: 1px solid #e5e7eb;">${safeData.groupName || '-'}</td>
                    </tr>
                </table>

                <h2 style="color: #333; margin-top: 25px;">📞 İletişim Bilgileri</h2>
                <table style="width: 100%; border-collapse: collapse; margin-bottom: 20px;">
                    <tr style="background: #f9fafb;">
                        <td style="padding: 12px; border: 1px solid #e5e7eb; font-weight: bold; width: 40%;">Sorumlu Kişi</td>
                        <td style="padding: 12px; border: 1px solid #e5e7eb;">${safeData.contactPerson || '-'}</td>
                    </tr>
                    <tr>
                        <td style="padding: 12px; border: 1px solid #e5e7eb; font-weight: bold;">E-posta</td>
                        <td style="padding: 12px; border: 1px solid #e5e7eb;">${safeData.email || '-'}</td>
                    </tr>
                    <tr style="background: #f9fafb;">
                        <td style="padding: 12px; border: 1px solid #e5e7eb; font-weight: bold;">Telefon</td>
                        <td style="padding: 12px; border: 1px solid #e5e7eb;">${safeData.phone || '-'}</td>
                    </tr>
                </table>

                <h2 style="color: #333; margin-top: 25px;">🎬 Oyun Detayları</h2>
                <table style="width: 100%; border-collapse: collapse; margin-bottom: 20px;">
                    <tr style="background: #f9fafb;">
                        <td style="padding: 12px; border: 1px solid #e5e7eb; font-weight: bold; width: 40%;">Oyun Adı</td>
                        <td style="padding: 12px; border: 1px solid #e5e7eb;">${safeData.playName || '-'}</td>
                    </tr>
                    <tr>
                        <td style="padding: 12px; border: 1px solid #e5e7eb; font-weight: bold;">Yazar</td>
                        <td style="padding: 12px; border: 1px solid #e5e7eb;">${safeData.writer || '-'}</td>
                    </tr>
                    <tr style="background: #f9fafb;">
                        <td style="padding: 12px; border: 1px solid #e5e7eb; font-weight: bold;">Oyun Türü</td>
                        <td style="padding: 12px; border: 1px solid #e5e7eb;">${safeData.playType || '-'}</td>
                    </tr>
                    <tr>
                        <td style="padding: 12px; border: 1px solid #e5e7eb; font-weight: bold;">Süre</td>
                        <td style="padding: 12px; border: 1px solid #e5e7eb;">${safeData.duration || '-'}</td>
                    </tr>
                    <tr style="background: #f9fafb;">
                        <td style="padding: 12px; border: 1px solid #e5e7eb; font-weight: bold;">Perde Sayısı</td>
                        <td style="padding: 12px; border: 1px solid #e5e7eb;">${safeData.acts || '-'}</td>
                    </tr>
                    <tr>
                        <td style="padding: 12px; border: 1px solid #e5e7eb; font-weight: bold;">Yaş Sınırı</td>
                        <td style="padding: 12px; border: 1px solid #e5e7eb;">${safeData.ageLimit || '-'}</td>
                    </tr>
                </table>

                <h3 style="color: #333;">Oyun Konusu / Yorum:</h3>
                <div style="padding: 15px; background: #f3f4f6; border-radius: 8px; margin-bottom: 20px;">
                    <p style="white-space: pre-wrap; margin: 0;">${safeData.synopsis || '-'}</p>
                </div>

                ${posterUrl ? `
                <h3 style="color: #333;">🖼️ Oyun Afişi:</h3>
                <div style="margin-bottom: 20px;">
                    <a href="${posterUrl}" style="color: #dc2626; text-decoration: underline;">Afişi Görüntüle / İndir</a>
                </div>
                ` : ''}

                <h2 style="color: #333; margin-top: 25px;">🛠️ Teknik ve Ekip</h2>
                <table style="width: 100%; border-collapse: collapse; margin-bottom: 20px;">
                    <tr style="background: #f9fafb;">
                        <td style="padding: 12px; border: 1px solid #e5e7eb; font-weight: bold; width: 40%;">Hazırlık Süresi</td>
                        <td style="padding: 12px; border: 1px solid #e5e7eb;">${safeData.preparationTime || '-'}</td>
                    </tr>
                    <tr>
                        <td style="padding: 12px; border: 1px solid #e5e7eb; font-weight: bold;">Toplam Katılımcı</td>
                        <td style="padding: 12px; border: 1px solid #e5e7eb;">${safeData.totalParticipants || '-'}</td>
                    </tr>
                    <tr style="background: #f9fafb;">
                        <td style="padding: 12px; border: 1px solid #e5e7eb; font-weight: bold;">Sahne Tercihi</td>
                        <td style="padding: 12px; border: 1px solid #e5e7eb;">${safeData.stagePreference || '-'}</td>
                    </tr>
                    <tr>
                        <td style="padding: 12px; border: 1px solid #e5e7eb; font-weight: bold;">Uygun Olmayan Günler</td>
                        <td style="padding: 12px; border: 1px solid #e5e7eb;">${safeData.unavailableDays?.join(', ') || 'Belirtilmedi'}</td>
                    </tr>
                </table>

                <h3 style="color: #333;">Teknik Ekip:</h3>
                <div style="padding: 15px; background: #f3f4f6; border-radius: 8px; margin-bottom: 15px;">
                    <p style="white-space: pre-wrap; margin: 0;">${safeData.technicalCrew || '-'}</p>
                </div>

                <h3 style="color: #333;">Oyuncular:</h3>
                <div style="padding: 15px; background: #f3f4f6; border-radius: 8px; margin-bottom: 15px;">
                    <p style="white-space: pre-wrap; margin: 0;">${safeData.cast || '-'}</p>
                </div>

                <h3 style="color: #333;">Sağlanamayan Teknik Gereklilikler:</h3>
                <div style="padding: 15px; background: #f3f4f6; border-radius: 8px; margin-bottom: 15px;">
                    <p style="white-space: pre-wrap; margin: 0;">${safeData.technicalRequirements || '-'}</p>
                </div>

                ${safeData.additionalNotes ? `
                <h3 style="color: #333;">Ek Notlar:</h3>
                <div style="padding: 15px; background: #fef3c7; border-radius: 8px; margin-bottom: 15px; border-left: 4px solid #f59e0b;">
                    <p style="white-space: pre-wrap; margin: 0;">${safeData.additionalNotes}</p>
                </div>
                ` : ''}

                <p style="margin-top: 30px; color: #666; font-size: 12px; border-top: 1px solid #e5e7eb; padding-top: 15px;">
                    Bu başvuru İYTE Tiyatro Haftası başvuru formundan gönderilmiştir.<br>
                    Tarih: ${new Date().toLocaleString('tr-TR')}
                </p>
            </div>
        `;

        const { error } = await resend.emails.send({
            from: 'İYTE Oyuncuları <onboarding@resend.dev>',
            to: TARGET_EMAIL,
            subject: `🎭 Festival Başvurusu: ${safeData.groupName} - ${safeData.playName}`,
            html: htmlContent
        });

        if (error) {
            console.error('Resend error:', error);
            return res.status(500).json({ error: 'E-posta gönderilemedi.' });
        }

        res.json({ success: true, message: 'Başvurunuz başarıyla alındı!' });
    } catch (err) {
        console.error('Festival application error:', err);
        res.status(500).json({ error: 'Sunucu hatası.' });
    }
});

// Topluluğa Katıl - E-posta bildirimi (rate limited)
app.post('/api/join-notification', emailLimiter, async (req, res) => {
    try {
        const { fullName, studentId, phone, email } = req.body;

        // Validation
        if (!fullName || !studentId || !email) {
            return res.status(400).json({ error: 'Zorunlu alanlar eksik.' });
        }

        if (!isValidEmail(email)) {
            return res.status(400).json({ error: 'Geçerli bir e-posta adresi girin.' });
        }

        // XSS temizleme
        const safeFullName = sanitizeHtml(fullName);
        const safeStudentId = sanitizeHtml(studentId);
        const safePhone = sanitizeHtml(phone);
        const safeEmail = sanitizeHtml(email);

        const { error } = await resend.emails.send({
            from: 'İYTE Oyuncuları <onboarding@resend.dev>',
            to: TARGET_EMAIL,
            subject: `🌟 Yeni Üye Başvurusu: ${safeFullName}`,
            html: `
                <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
                    <h2 style="color: #dc2626; border-bottom: 2px solid #dc2626; padding-bottom: 10px;">
                        🌟 Yeni Üye Başvurusu
                    </h2>
                    <table style="width: 100%; border-collapse: collapse;">
                        <tr style="background: #f9fafb;">
                            <td style="padding: 12px; border: 1px solid #e5e7eb; font-weight: bold;">İsim Soyisim</td>
                            <td style="padding: 12px; border: 1px solid #e5e7eb;">${safeFullName}</td>
                        </tr>
                        <tr>
                            <td style="padding: 12px; border: 1px solid #e5e7eb; font-weight: bold;">Öğrenci No</td>
                            <td style="padding: 12px; border: 1px solid #e5e7eb;">${safeStudentId}</td>
                        </tr>
                        <tr style="background: #f9fafb;">
                            <td style="padding: 12px; border: 1px solid #e5e7eb; font-weight: bold;">Telefon</td>
                            <td style="padding: 12px; border: 1px solid #e5e7eb;">${safePhone}</td>
                        </tr>
                        <tr>
                            <td style="padding: 12px; border: 1px solid #e5e7eb; font-weight: bold;">E-posta</td>
                            <td style="padding: 12px; border: 1px solid #e5e7eb;">${safeEmail}</td>
                        </tr>
                    </table>
                    <p style="margin-top: 20px; color: #666; font-size: 12px;">
                        Bu başvuru veritabanına da kaydedilmiştir.<br>
                        Tarih: ${new Date().toLocaleString('tr-TR')}
                    </p>
                </div>
            `
        });

        if (error) {
            console.error('Resend error:', error);
            return res.status(500).json({ error: 'E-posta bildirimi gönderilemedi.' });
        }

        res.json({ success: true });
    } catch (err) {
        console.error('Join notification error:', err);
        res.status(500).json({ error: 'Sunucu hatası.' });
    }
});

// Error handler
app.use((err, req, res, next) => {
    console.error('Unhandled error:', err);
    res.status(500).json({ error: 'Beklenmeyen bir hata oluştu.' });
});

app.listen(PORT, () => {
    console.log(`🎭 İYTE Oyuncuları API çalışıyor: http://localhost:${PORT}`);
    console.log('🔒 Güvenlik önlemleri aktif: Helmet, Rate Limiter, XSS Koruması, JWT');
});
