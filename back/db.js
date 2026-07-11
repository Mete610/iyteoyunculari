const { createClient } = require('@libsql/client');
const path = require('path');
const fs = require('fs');

// Determine database url and token
const isProduction = process.env.NODE_ENV === 'production';
const tursoUrl = process.env.TURSO_DATABASE_URL;
const tursoToken = process.env.TURSO_AUTH_TOKEN;

let dbUrl;
let dbToken = tursoToken;

if (tursoUrl) {
    dbUrl = tursoUrl;
} else {
    // Fallback to local sqlite file
    const localDbPath = path.join(__dirname, 'local.db');
    dbUrl = `file:${localDbPath}`;
    dbToken = undefined;
    console.log(`ℹ️ TURSO_DATABASE_URL environment variable is missing. Using local SQLite database at: ${localDbPath}`);
}

const db = createClient({
    url: dbUrl,
    authToken: dbToken,
});

/**
 * Initializes the SQLite/libSQL database schemas if they don't exist.
 */
async function initializeDatabase() {
    try {
        console.log('⏳ Initializing database tables...');

        // 1. Plays Table
        await db.execute(`
            CREATE TABLE IF NOT EXISTS plays (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                play_date TEXT NOT NULL,
                image_url TEXT NOT NULL,
                short_description TEXT NOT NULL,
                long_description TEXT NOT NULL,
                status TEXT NOT NULL,
                director TEXT NOT NULL,
                youtube_id TEXT
            )
        `);

        // 2. Settings Table
        await db.execute(`
            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            )
        `);

        // 3. Members Table
        await db.execute(`
            CREATE TABLE IF NOT EXISTS members (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                full_name TEXT NOT NULL,
                student_id TEXT NOT NULL,
                phone TEXT NOT NULL,
                email TEXT NOT NULL,
                created_at TEXT NOT NULL
            )
        `);

        // Ensure default settings are populated
        const defaultSettings = [
            { key: 'festival_active', value: 'true' },
            { key: 'join_active', value: 'true' },
            { key: 'festival_date_range', value: '6-10 Nisan 2025' },
            { key: 'festival_unavailable_options', value: '6 Nisan, 7 Nisan, 8 Nisan, 9 Nisan, 10 Nisan' },
            { key: 'festival_hero_image', value: '' },
            { key: 'festival_stage_plan_image', value: 'https://lh7-rt.googleusercontent.com/formsz/AN7BsVCyQImIuzV14qk69yL-YO_q9MvnXndZxCOas1r_LAPxUND5ldqFOf4JERo8l33E0NsZkqB8xU9mN1KkFKhfKcG95sDG1Brm-9H3ZmXkdxpxnzBrV0d_sxO6sBRFeouaCf__ybrpWGrOUzV22Iv3T9Wus7D-6tJrC7gvghlMRg-x43jmFCw-va4VFt8z9W3BhRKC_3uRxR16N1nE=w740?key=QdR8Hegmu-INhepQJayKfw' }
        ];

        for (const setting of defaultSettings) {
            // Insert default setting if it doesn't exist
            const result = await db.execute({
                sql: 'SELECT key FROM settings WHERE key = ?',
                args: [setting.key]
            });
            if (result.rows.length === 0) {
                await db.execute({
                    sql: 'INSERT INTO settings (key, value) VALUES (?, ?)',
                    args: [setting.key, setting.value]
                });
            }
        }

        console.log('✅ Database tables initialized successfully.');
    } catch (error) {
        console.error('❌ Error initializing database:', error);
        throw error;
    }
}

module.exports = {
    db,
    initializeDatabase
};
