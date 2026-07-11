require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { db, initializeDatabase } = require('./db');

const backupFilePath = '/tmp/file_attachments/db_cluster-04-01-2026@02-29-25.backup/db_cluster-04-01-2026@02-29-25.backup';

async function runImport() {
    try {
        console.log('🚀 Starting backup SQL parse and import to Turso/SQLite...');
        await initializeDatabase();

        if (!fs.existsSync(backupFilePath)) {
            console.error(`❌ Backup file not found at: ${backupFilePath}`);
            process.exit(1);
        }

        const content = fs.readFileSync(backupFilePath, 'utf8');
        const lines = content.split('\n');

        let currentTable = null;
        let playsCount = 0;
        let settingsCount = 0;
        let membersCount = 0;

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i].trim();

            if (line.startsWith('COPY public.plays ')) {
                currentTable = 'plays';
                continue;
            } else if (line.startsWith('COPY public.settings ')) {
                currentTable = 'settings';
                continue;
            } else if (line.startsWith('COPY public."Katılımcılar" ')) {
                currentTable = 'members';
                continue;
            } else if (line === '\\.') {
                currentTable = null;
                continue;
            }

            if (currentTable && line) {
                // Parse tab separated columns
                const parts = line.split('\t');

                if (currentTable === 'plays') {
                    // Postgres plays: id, title, play_date, image_url, short_description, long_description, status, director, cast_members, crew_members, youtube_id, created_at
                    const id = parseInt(parts[0]);
                    const title = parts[1];
                    const play_date = parts[2];
                    const image_url = parts[3];
                    const short_description = parts[4];
                    const long_description = parts[5];
                    const status = parts[6];
                    const director = parts[7];
                    const youtube_id = parts[10] === '\\N' ? '' : parts[10];

                    await db.execute({
                        sql: `INSERT OR REPLACE INTO plays (id, title, play_date, image_url, short_description, long_description, status, director, youtube_id)
                              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                        args: [id, title, play_date, image_url, short_description, long_description, status, director, youtube_id]
                    });
                    playsCount++;

                } else if (currentTable === 'settings') {
                    // Postgres settings: id, key, value
                    const key = parts[1];
                    let value = parts[2];
                    if (value === 't') value = 'true';
                    if (value === 'f') value = 'false';

                    await db.execute({
                        sql: `INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)`,
                        args: [key, value]
                    });
                    settingsCount++;

                } else if (currentTable === 'members') {
                    // Postgres Katılımcılar (members): id, isim, ogrenci_no, tel_no, mail
                    const id = parseInt(parts[0]);
                    const full_name = parts[1];
                    const student_id = parts[2];
                    const phone = parts[3] === '\\N' ? '' : parts[3];
                    const email = parts[4];

                    await db.execute({
                        sql: `INSERT OR REPLACE INTO members (id, full_name, student_id, phone, email, created_at)
                              VALUES (?, ?, ?, ?, ?, ?)`,
                        args: [id, full_name, student_id, phone, email, new Date().toISOString()]
                    });
                    membersCount++;
                }
            }
        }

        console.log(`🎉 Backup Import Completed!`);
        console.log(`- Plays imported: ${playsCount}`);
        console.log(`- Settings imported: ${settingsCount}`);
        console.log(`- Members imported: ${membersCount}`);
        process.exit(0);

    } catch (err) {
        console.error('❌ Import error:', err);
        process.exit(1);
    }
}

runImport();
