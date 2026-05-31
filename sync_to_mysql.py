import sqlite3
import json
import os
import sys

DB_NAME = "mindluster_data.db"
CONFIG_FILE = "db_config.json"

def load_config():
    if not os.path.exists(CONFIG_FILE):
        print(f"Error: {CONFIG_FILE} not found. Please create it or copy the template.")
        sys.exit(1)
    try:
        with open(CONFIG_FILE, 'r') as f:
            return json.load(f)
    except Exception as e:
        print(f"Error reading config file: {e}")
        sys.exit(1)

def get_mysql_connection(config):
    try:
        import pymysql
    except ImportError:
        print("\n[!] Error: 'pymysql' package is not installed. We need it to connect to your remote MySQL server.")
        print("    Please install it by running: pip install pymysql\n")
        sys.exit(1)
        
    try:
        conn = pymysql.connect(
            host=config.get("mysql_host", "localhost"),
            user=config.get("mysql_user", "root"),
            password=config.get("mysql_password", ""),
            database=config.get("mysql_database", "mindluster"),
            port=config.get("mysql_port", 3306),
            charset='utf8mb4',
            cursorclass=pymysql.cursors.DictCursor
        )
        return conn
    except Exception as e:
        print(f"Error connecting to MySQL: {e}")
        sys.exit(1)

def main():
    config = load_config()
    if not config.get("use_mysql", False):
        print("\n[!] Remote MySQL is currently set to 'false' in db_config.json.")
        print("    Please configure your database credentials and set 'use_mysql': true to run the sync.\n")
        return

    # Check local SQLite DB
    if not os.path.exists(DB_NAME):
        print(f"Error: Local database {DB_NAME} not found. Scrape some courses first!")
        return

    print("[*] Connecting to SQLite local database...")
    sqlite_conn = sqlite3.connect(DB_NAME)
    sqlite_conn.row_factory = sqlite3.Row
    sqlite_cursor = sqlite_conn.cursor()

    # Get local courses
    sqlite_cursor.execute("SELECT * FROM courses")
    rows = sqlite_cursor.fetchall()
    total_courses = len(rows)
    print(f"[*] Found {total_courses} courses in local SQLite database.")

    if total_courses == 0:
        print("No courses to migrate. Run the scraper first.")
        sqlite_conn.close()
        return

    print("[*] Connecting to remote MySQL database...")
    mysql_conn = get_mysql_connection(config)
    
    try:
        with mysql_conn.cursor() as mysql_cursor:
            # Verify / Create table in MySQL
            print("[*] Verifying/creating MySQL database tables...")
            mysql_cursor.execute("""
            CREATE TABLE IF NOT EXISTS courses (
                id INT PRIMARY KEY,
                title VARCHAR(255),
                url VARCHAR(500),
                category VARCHAR(100),
                lessons_count INT,
                rating_value FLOAT,
                rating_count INT,
                youtube_embed_url VARCHAR(500),
                image_url VARCHAR(500),
                description TEXT,
                lessons_json TEXT,
                scraped_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            ) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci
            """)
            mysql_conn.commit()

            print(f"[*] Starting migration of {total_courses} records...")
            
            migrated_count = 0
            for idx, row in enumerate(rows):
                sql = """
                INSERT INTO courses (
                    id, title, url, category, lessons_count, rating_value, rating_count, youtube_embed_url, image_url, description, lessons_json
                ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                ON DUPLICATE KEY UPDATE 
                    title=VALUES(title), url=VALUES(url), category=VALUES(category), 
                    lessons_count=VALUES(lessons_count), rating_value=VALUES(rating_value), 
                    rating_count=VALUES(rating_count), youtube_embed_url=VALUES(youtube_embed_url), 
                    image_url=VALUES(image_url), description=VALUES(description), lessons_json=VALUES(lessons_json)
                """
                mysql_cursor.execute(sql, (
                    row['id'], row['title'], row['url'], row['category'], row['lessons_count'],
                    row['rating_value'], row['rating_count'], row['youtube_embed_url'], row['image_url'], row['description'], row.get('lessons_json')
                ))
                
                migrated_count += 1
                if migrated_count % 50 == 0 or migrated_count == total_courses:
                    mysql_conn.commit()
                    print(f"    -> Migrated {migrated_count}/{total_courses} courses...")

            print(f"\n[+] Success! Successfully migrated {migrated_count} courses to your remote MySQL server.")

    except Exception as e:
        print(f"Error during migration: {e}")
    finally:
        sqlite_conn.close()
        mysql_conn.close()

if __name__ == "__main__":
    main()
