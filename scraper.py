import urllib.request
import urllib.error
import sqlite3
import csv
import json
import re
import os
import time
import sys
import argparse

DB_NAME = "mindluster_data.db"
CSV_NAME = "mindluster_courses.csv"

def init_db():
    conn = sqlite3.connect(DB_NAME)
    cursor = conn.cursor()
    
    # Create tables
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS courses (
        id INTEGER PRIMARY KEY,
        title TEXT,
        url TEXT,
        category TEXT,
        lessons_count INTEGER,
        rating_value REAL,
        rating_count INTEGER,
        youtube_embed_url TEXT,
        image_url TEXT,
        description TEXT,
        scraped_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
    """)
    
    # Dynamic schema migration for lessons_json
    try:
        cursor.execute("SELECT lessons_json FROM courses LIMIT 1")
    except sqlite3.OperationalError:
        print("Migrating database: adding 'lessons_json' column to 'courses' table...")
        cursor.execute("ALTER TABLE courses ADD COLUMN lessons_json TEXT")
        conn.commit()
    
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS progress (
        id INTEGER PRIMARY KEY,
        url TEXT,
        status TEXT DEFAULT 'pending', -- 'pending', 'completed', 'failed'
        error TEXT
    )
    """)
    
    conn.commit()
    return conn

def load_catalog_into_progress(conn):
    cursor = conn.cursor()
    
    # Check if progress table already has data
    cursor.execute("SELECT COUNT(*) FROM progress")
    count = cursor.fetchone()[0]
    
    if count > 0:
        print(f"Progress table already populated with {count} courses.")
        return
        
    if not os.path.exists(CSV_NAME):
        print(f"Error: {CSV_NAME} catalog not found. Please run sitemap scraper first.")
        sys.exit(1)
        
    print(f"Loading catalog from {CSV_NAME} into database...")
    courses_to_insert = []
    with open(CSV_NAME, 'r', encoding='utf-8') as f:
        reader = csv.DictReader(f)
        for row in reader:
            courses_to_insert.append((int(row['id']), row['url']))
            
    cursor.executemany("INSERT OR IGNORE INTO progress (id, url) VALUES (?, ?)", courses_to_insert)
    conn.commit()
    print(f"Loaded {len(courses_to_insert)} courses into progress tracker.")

def fetch_page(url):
    req = urllib.request.Request(
        url,
        headers={
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            'Accept-Language': 'en-US,en;q=0.9'
        }
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as response:
            return response.read().decode('utf-8', errors='ignore')
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return "404"
        raise e

def fetch_lesson_video_id(lesson_id, delay=0.15):
    url = f"https://www.mindluster.com/lesson/{lesson_id}-video"
    try:
        time.sleep(delay)
        html = fetch_page(url)
        # Match youtube embed URL
        match = re.search(r'youtube\.com/embed/([a-zA-Z0-9_-]+)', html)
        if match:
            return match.group(1)
        match2 = re.search(r'youtube\.com/watch\?v=([a-zA-Z0-9_-]+)', html)
        if match2:
            return match2.group(1)
        match3 = re.search(r'youtube\.com/vi/([a-zA-Z0-9_-]+)', html)
        if match3:
            return match3.group(1)
    except Exception as e:
        print(f"    -> [!] Error scraping lesson video ID for {lesson_id}: {e}")
    return None

def parse_course_html(html, course_id, default_url):
    # 1. Parse JSON-LD scripts
    scripts = re.findall(r'<script[^>]*type=["\']application/ld\+json["\'][^>]*>(.*?)</script>', html, re.DOTALL)
    course_json = None
    for script_content in scripts:
        try:
            data = json.loads(script_content.strip())
            if isinstance(data, dict) and data.get("@type") == "Course":
                course_json = data
                break
        except Exception:
            continue
            
    # Extract fields from JSON-LD if available
    title = None
    description = None
    youtube_embed_url = None
    image_url = None
    rating_value = None
    rating_count = None
    
    if course_json:
        title = course_json.get("name")
        description = course_json.get("description")
        
        # Get offer details if present
        offers = course_json.get("offers", {})
        
        # Get aggregate rating
        rating = course_json.get("aggregateRating", {})
        if rating:
            rating_value = rating.get("ratingValue")
            rating_count = rating.get("ratingCount")
            
        # Get video/embed part
        has_part = course_json.get("hasPart", {})
        if isinstance(has_part, dict):
            youtube_embed_url = has_part.get("embedUrl") or has_part.get("contentUrl")
            thumbs = has_part.get("thumbnailUrl")
            if isinstance(thumbs, list) and len(thumbs) > 0:
                image_url = thumbs[0]
            elif isinstance(thumbs, str):
                image_url = thumbs
                
    # Fallback/Additional Regex extracts
    if not title:
        # Try extracting from <title> or <h1>
        title_match = re.search(r'<title>(.*?)</title>', html, re.IGNORECASE)
        if title_match:
            title = title_match.group(1).replace("- Mind Luster", "").strip()
            
    if not image_url:
        # Try og:image
        og_match = re.search(r'<meta property=["\']og:image["\'] content=["\'](.*?)["\']', html, re.IGNORECASE)
        if og_match:
            image_url = og_match.group(1).strip()
            
    # Extract category/track
    # Track : <span><h2 style="font-size:18px;display:inline-block"><b>Programming</b></h2></span>
    category = None
    cat_match = re.search(r'Track\s*:\s*<span><h2[^>]*><b>(.*?)</b>', html, re.DOTALL | re.IGNORECASE)
    if cat_match:
        category = cat_match.group(1).strip()
    else:
        # Try breadcrumb
        # <li class="breadcrumb-item color"><a class="color" href=".../certified/cat/1/Programming">Programming</a></li>
        cat_match_bc = re.search(r'certified/cat/\d+/([^"\' >]+)', html, re.IGNORECASE)
        if cat_match_bc:
            category = cat_match_bc.group(1).replace('-', ' ').strip()

    # Extract lessons count and individual lesson titles/urls
    lessons_list = []
    a_tags = re.findall(r'(<a\s+[^>]*href=["\']https://www\.mindluster\.com/lesson/(\d+)-video["\'][^>]*>)', html)
    print(f"  -> Scraping YouTube video IDs for {len(a_tags)} lessons...")
    for a_tag, lesson_id in a_tags:
        title_match = re.search(r'title=["\']([^"\']+)["\']', a_tag)
        title_val = title_match.group(1) if title_match else "Lesson Video"
        
        # Scrape video ID
        video_id = fetch_lesson_video_id(lesson_id)
        
        lessons_list.append({
            'id': int(lesson_id) if lesson_id.isdigit() else None,
            'title': title_val,
            'url': f"https://www.mindluster.com/lesson/{lesson_id}-video",
            'video_id': video_id
        })

    lessons_count = len(lessons_list)
    if lessons_count == 0:
        lessons_match = re.search(r'Lessons no\s*:\s*<span><strong>(\d+)</strong></span>', html, re.IGNORECASE)
        if lessons_match:
            lessons_count = int(lessons_match.group(1))
            
    return {
        'id': course_id,
        'title': title or f"Course {course_id}",
        'url': default_url,
        'category': category or "Unknown",
        'lessons_count': lessons_count or 0,
        'rating_value': rating_value,
        'rating_count': rating_count or 0,
        'youtube_embed_url': youtube_embed_url,
        'image_url': image_url,
        'description': description or "",
        'lessons_json': json.dumps(lessons_list) if lessons_list else None
    }

# MySQL Remote Synchronization Helpers
def get_mysql_connection(config):
    try:
        import pymysql
    except ImportError:
        print("\n[!] Warning: 'pymysql' package is not installed. Remote MySQL sync will be disabled.")
        print("    Please install it by running: pip install pymysql\n")
        return None
        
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
        print(f"\n[!] Error connecting to MySQL Database: {e}\n")
        return None

def init_mysql_db(conn):
    if not conn:
        return
    try:
        with conn.cursor() as cursor:
            # Create courses table in MySQL
            cursor.execute("""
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
        conn.commit()
        print("[*] MySQL courses table verified/created successfully.")
    except Exception as e:
        print(f"[!] Error creating MySQL database table: {e}")

def insert_course_to_mysql(conn, data):
    if not conn:
        return
    try:
        conn.ping(reconnect=True)
        with conn.cursor() as cursor:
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
            cursor.execute(sql, (
                data['id'], data['title'], data['url'], data['category'], data['lessons_count'],
                data['rating_value'], data['rating_count'], data['youtube_embed_url'], data['image_url'], data['description'], data['lessons_json']
            ))
        conn.commit()
    except Exception as e:
        print(f"    -> [!] Failed syncing course ID {data['id']} to remote MySQL: {e}")

def sync_progress_with_mysql(sqlite_conn, mysql_conn):
    if not mysql_conn:
        return
    try:
        sqlite_cursor = sqlite_conn.cursor()
        print("[*] Syncing progress tracker with remote MySQL database...")
        mysql_conn.ping(reconnect=True)
        with mysql_conn.cursor() as mysql_cursor:
            mysql_cursor.execute("SELECT id FROM courses")
            completed_ids = [row['id'] for row in mysql_cursor.fetchall()]
            
        if completed_ids:
            chunk_size = 500
            for i in range(0, len(completed_ids), chunk_size):
                chunk = completed_ids[i:i + chunk_size]
                placeholders = ','.join(['?'] * len(chunk))
                sqlite_cursor.execute(f"UPDATE progress SET status = 'completed' WHERE id IN ({placeholders})", chunk)
            sqlite_conn.commit()
            print(f"[+] Synced completed state for {len(completed_ids)} courses from MySQL.")
    except Exception as e:
        print(f"[!] Warning: Failed to sync progress from remote MySQL: {e}")

def export_stats_only(is_syncing=True):
    if not os.path.exists(DB_NAME):
        return
    try:
        conn = sqlite3.connect(DB_NAME)
        cursor = conn.cursor()
        cursor.execute("SELECT COUNT(*) FROM courses")
        scraped = cursor.fetchone()[0]
        cursor.execute("SELECT COUNT(*) FROM progress")
        total = cursor.fetchone()[0]
        stats = {
            "total_scraped": scraped,
            "total_catalog": total,
            "is_syncing": is_syncing
        }
        os.makedirs('data', exist_ok=True)
        with open('data/stats.json', 'w', encoding='utf-8') as f:
            json.dump(stats, f, indent=2)
        conn.close()
    except Exception as e:
        print(f"Error exporting live stats: {e}")

def export_static_json():
    if not os.path.exists(DB_NAME):
        return
    conn = sqlite3.connect(DB_NAME)
    conn.row_factory = sqlite3.Row
    cursor = conn.cursor()
    
    # 1. Stats
    cursor.execute("SELECT COUNT(*) FROM courses")
    scraped = cursor.fetchone()[0]
    cursor.execute("SELECT COUNT(*) FROM progress")
    total = cursor.fetchone()[0]
    stats = {
        "total_scraped": scraped,
        "total_catalog": total,
        "is_syncing": False
    }
    os.makedirs('data', exist_ok=True)
    with open('data/stats.json', 'w', encoding='utf-8') as f:
        json.dump(stats, f, indent=2)
        
    # 2. Categories
    cursor.execute("""
        SELECT category, COUNT(*) as count 
        FROM courses 
        GROUP BY category 
        ORDER BY count DESC
    """)
    categories = [{"name": r["category"], "count": r["count"]} for r in cursor.fetchall()]
    with open('data/categories.json', 'w', encoding='utf-8') as f:
        json.dump(categories, f, indent=2)
        
    # 3. Courses (All courses details)
    cursor.execute("SELECT * FROM courses ORDER BY id")
    courses = [dict(r) for r in cursor.fetchall()]
    with open('data/courses.json', 'w', encoding='utf-8') as f:
        json.dump(courses, f, indent=2)
        
    conn.close()
    print("[*] Successfully exported static JSON database files to data/")

def main():
    parser = argparse.ArgumentParser(description="MindLuster Course Details Scraper")
    parser.add_argument("--limit", type=int, default=None, help="Number of courses to scrape in this run")
    parser.add_argument("--delay", type=float, default=0.8, help="Delay in seconds between requests")
    args = parser.parse_args()

    # Load Database Sync Config
    db_config = {}
    config_file = "db_config.json"
    if os.path.exists(config_file):
        try:
            with open(config_file, 'r') as f:
                db_config = json.load(f)
        except Exception as e:
            print(f"Warning: Failed to load db_config.json: {e}")
            
    use_mysql = db_config.get("use_mysql", False)
    mysql_conn = None
    if use_mysql:
        print("[*] Remote MySQL synchronization is enabled. Connecting to MySQL...")
        mysql_conn = get_mysql_connection(db_config)
        if mysql_conn:
            init_mysql_db(mysql_conn)
        else:
            print("[!] Warning: Could not connect to remote MySQL. Sync will be disabled.")

    conn = init_db()
    load_catalog_into_progress(conn)
    
    # Sync progress with MySQL if connection exists
    if mysql_conn:
        sync_progress_with_mysql(conn, mysql_conn)
        
    cursor = conn.cursor()
    
    # Get pending courses
    cursor.execute("SELECT id, url FROM progress WHERE status = 'pending' ORDER BY id")
    pending = cursor.fetchall()
    
    total_pending = len(pending)
    print(f"Found {total_pending} pending courses to scrape.")
    
    if total_pending == 0:
        print("All courses already scraped!")
        return

    to_scrape = pending
    if args.limit:
        to_scrape = pending[:args.limit]
        print(f"Limiting this run to {len(to_scrape)} courses.")
        
    count = 0
    start_time = time.time()
    
    # Mark status as syncing in stats.json
    export_stats_only(is_syncing=True)
    
    try:
        for course_id, url in to_scrape:
            count += 1
            print(f"[{count}/{len(to_scrape)}] Scraped Course ID {course_id}...")
            
            try:
                html = fetch_page(url)
                if html == "404":
                    print(f"  -> Course {course_id} returned HTTP 404 (not found). Marking as completed with no data.")
                    cursor.execute("UPDATE progress SET status = 'completed', error = '404 Not Found' WHERE id = ?", (course_id,))
                    conn.commit()
                    continue
                    
                data = parse_course_html(html, course_id, url)
                
                # Insert details
                cursor.execute("""
                INSERT OR REPLACE INTO courses (
                    id, title, url, category, lessons_count, rating_value, rating_count, youtube_embed_url, image_url, description, lessons_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """, (
                    data['id'], data['title'], data['url'], data['category'], data['lessons_count'],
                    data['rating_value'], data['rating_count'], data['youtube_embed_url'], data['image_url'], data['description'], data['lessons_json']
                ))
                
                # Update progress
                cursor.execute("UPDATE progress SET status = 'completed', error = NULL WHERE id = ?", (course_id,))
                conn.commit()
                
                # Export live stats to JSON
                export_stats_only(is_syncing=True)
                
                # Sync to MySQL if enabled
                if mysql_conn:
                    insert_course_to_mysql(mysql_conn, data)
                
                # Visual success log
                print(f"  -> Title: {data['title'][:40]}... | Category: {data['category']} | Lessons: {data['lessons_count']}")
                
            except Exception as e:
                print(f"  -> Error scraping Course ID {course_id}: {e}")
                cursor.execute("UPDATE progress SET status = 'failed', error = ? WHERE id = ?", (str(e), course_id))
                conn.commit()
                
            # Inter-request delay
            time.sleep(args.delay)
            
    except KeyboardInterrupt:
        print("\nScraping interrupted by user. Progress has been saved in the database.")
        
    finally:
        conn.close()
        
        # Export static JSON database files for GitHub Pages
        try:
            print("[*] Generating static JSON database files for GitHub Pages...")
            export_static_json()
        except Exception as e:
            print(f"Error exporting static JSON files: {e}")
            
        elapsed = time.time() - start_time
        print(f"\nFinished run. Scraped {count} items in {elapsed:.2f} seconds.")

if __name__ == "__main__":
    main()
