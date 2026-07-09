require('dotenv').config();
const { createClient } = require('@supabase/supabase-js');
const { db, initializeDatabase } = require('./db');

const supabaseUrl = process.env.SUPABASE_URL || 'https://zvzjmkpoepbfctoqwwpz.supabase.co';
const supabaseServiceKey = process.env.SUPABASE_SERVICE_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inp2empta3BvZXBiZmN0b3F3d3B6Iiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc2ODEzMDM1NiwiZXhwIjoyMDgzNzA2MzU2fQ.dCW20z8iITRMwZ0ROxA-jr7AQ2eZ4cVxqKYBFQMAi1w';

if (!supabaseUrl || !supabaseServiceKey) {
    console.error('❌ Error: Missing SUPABASE_URL or SUPABASE_SERVICE_KEY in environment variables.');
    process.exit(1);
}

const supabase = createClient(supabaseUrl, supabaseServiceKey);

async function runMigration() {
    try {
        console.log('🚀 Starting database migration from Supabase to Turso/SQLite...');

        // 1. Initialize local tables if not existing
        await initializeDatabase();

        // 2. Migrate Plays
        console.log('📦 Migrating table: plays...');
        const { data: plays, error: playsErr } = await supabase.from('plays').select('*');
        if (playsErr) {
            console.error('❌ Error fetching plays from Supabase:', playsErr.message);
        } else if (plays && plays.length > 0) {
            console.log(`Found ${plays.length} plays. Inserting into destination DB...`);
            for (const play of plays) {
                await db.execute({
                    sql: `INSERT OR REPLACE INTO plays (id, title, play_date, image_url, short_description, long_description, status, director, youtube_id)
                          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                    args: [
                        play.id,
                        play.title || '',
                        play.play_date || '',
                        play.image_url || '',
                        play.short_description || '',
                        play.long_description || '',
                        play.status || '',
                        play.director || '',
                        play.youtube_id || ''
                    ]
                });
            }
            console.log('✅ Plays migrated.');
        } else {
            console.log('ℹ️ No plays found in Supabase.');
        }

        // 3. Migrate Settings
        console.log('📦 Migrating table: settings...');
        const { data: settings, error: settingsErr } = await supabase.from('settings').select('*');
        if (settingsErr) {
            console.error('❌ Error fetching settings from Supabase:', settingsErr.message);
        } else if (settings && settings.length > 0) {
            console.log(`Found ${settings.length} settings. Inserting into destination DB...`);
            for (const setting of settings) {
                await db.execute({
                    sql: `INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)`,
                    args: [setting.key, String(setting.value)]
                });
            }
            console.log('✅ Settings migrated.');
        } else {
            console.log('ℹ️ No settings found in Supabase.');
        }

        // 4. Migrate Members
        console.log('📦 Migrating table: members...');
        const { data: members, error: membersErr } = await supabase.from('members').select('*');
        if (membersErr) {
            console.error('❌ Error fetching members from Supabase:', membersErr.message);
        } else if (members && members.length > 0) {
            console.log(`Found ${members.length} members. Inserting into destination DB...`);
            for (const member of members) {
                await db.execute({
                    sql: `INSERT OR REPLACE INTO members (id, full_name, student_id, phone, email, created_at)
                          VALUES (?, ?, ?, ?, ?, ?)`,
                    args: [
                        member.id,
                        member.full_name || '',
                        member.student_id || '',
                        member.phone || '',
                        member.email || '',
                        member.created_at || new Date().toISOString()
                    ]
                });
            }
            console.log('✅ Members migrated.');
        } else {
            console.log('ℹ️ No members found in Supabase.');
        }

        console.log('🎉 Database migration completed successfully!');
        process.exit(0);
    } catch (error) {
        console.error('❌ Critical migration error:', error);
        process.exit(1);
    }
}

runMigration();
