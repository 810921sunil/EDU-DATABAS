from flask import Flask, jsonify, request, send_from_directory
import sqlite3
import os

app = Flask(__name__, static_folder='.', static_url_path='')
DB_NAME = "mindluster_data.db"

def get_db_connection():
    conn = sqlite3.connect(DB_NAME)
    conn.row_factory = sqlite3.Row
    return conn

@app.after_request
def after_request(response):
    response.headers.add('Access-Control-Allow-Origin', '*')
    response.headers.add('Access-Control-Allow-Headers', 'Content-Type,Authorization')
    response.headers.add('Access-Control-Allow-Methods', 'GET,PUT,POST,DELETE,OPTIONS')
    return response

@app.route('/')
def index():
    return send_from_directory(app.static_folder, 'index.html')

@app.route('/api/stats')
def get_stats():
    if not os.path.exists(DB_NAME):
        return jsonify({
            'total_scraped': 0,
            'total_catalog': 0,
            'is_syncing': False,
            'status': 'no_db'
        })
        
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        # Total courses details scraped
        cursor.execute("SELECT COUNT(*) FROM courses")
        total_scraped = cursor.fetchone()[0]
        
        # Stats from progress tracker
        cursor.execute("SELECT COUNT(*) FROM progress")
        total_catalog = cursor.fetchone()[0]
        
        cursor.execute("SELECT COUNT(*) FROM progress WHERE status = 'completed'")
        completed = cursor.fetchone()[0]
        
        cursor.execute("SELECT COUNT(*) FROM progress WHERE status = 'failed'")
        failed = cursor.fetchone()[0]
        
        cursor.execute("SELECT COUNT(*) FROM progress WHERE status = 'pending'")
        pending = cursor.fetchone()[0]
        
        # Read is_syncing status from stats.json (which is written by the scraper in real-time)
        is_syncing = False
        if os.path.exists('data/stats.json'):
            try:
                import json
                with open('data/stats.json', 'r') as f:
                    stats_data = json.load(f)
                    is_syncing = stats_data.get('is_syncing', False)
            except Exception:
                pass
        
        return jsonify({
            'total_scraped': total_scraped,
            'total_catalog': total_catalog,
            'completed': completed,
            'failed': failed,
            'pending': pending,
            'is_syncing': is_syncing,
            'status': 'active'
        })
    except Exception as e:
        return jsonify({'error': str(e)}), 500
    finally:
        conn.close()

@app.route('/api/categories')
def get_categories():
    if not os.path.exists(DB_NAME):
        return jsonify([])
        
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        # Group by category and order by count descending
        cursor.execute("""
            SELECT category, COUNT(*) as count 
            FROM courses 
            GROUP BY category 
            ORDER BY count DESC
        """)
        rows = cursor.fetchall()
        categories = [{'name': row['category'], 'count': row['count']} for row in rows]
        return jsonify(categories)
    except Exception as e:
        return jsonify({'error': str(e)}), 500
    finally:
        conn.close()

@app.route('/api/courses')
def get_courses():
    if not os.path.exists(DB_NAME):
        return jsonify({'courses': [], 'total_pages': 0, 'total_courses': 0})
        
    page = request.args.get('page', 1, type=int)
    limit = request.args.get('limit', 12, type=int)
    search = request.args.get('search', '', type=str).strip()
    category = request.args.get('category', '', type=str).strip()
    ids_str = request.args.get('ids', '', type=str).strip()
    
    offset = (page - 1) * limit
    
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        # Build query filters
        query_parts = []
        params = []
        
        if ids_str:
            ids_list = [x.strip() for x in ids_str.split(',') if x.strip().isdigit()]
            if ids_list:
                placeholders = ','.join(['?'] * len(ids_list))
                query_parts.append(f"id IN ({placeholders})")
                params.extend([int(x) for x in ids_list])
            else:
                return jsonify({'courses': [], 'page': page, 'limit': limit, 'total_pages': 0, 'total_courses': 0})
        
        if search:
            query_parts.append("title LIKE ?")
            params.append(f"%{search}%")
            
        if category and category != 'All':
            query_parts.append("category = ?")
            params.append(category)
            
        filter_str = ""
        if query_parts:
            filter_str = "WHERE " + " AND ".join(query_parts)
            
        # Count total matched
        count_query = f"SELECT COUNT(*) FROM courses {filter_str}"
        cursor.execute(count_query, params)
        total_courses = cursor.fetchone()[0]
        
        # Get paginated matches
        courses_query = f"""
            SELECT id, title, url, category, lessons_count, rating_value, rating_count, youtube_embed_url, image_url, description
            FROM courses
            {filter_str}
            ORDER BY id
            LIMIT ? OFFSET ?
        """
        cursor.execute(courses_query, params + [limit, offset])
        rows = cursor.findall() if hasattr(cursor, 'findall') else cursor.fetchall()
        
        courses_list = [dict(row) for row in rows]
        total_pages = (total_courses + limit - 1) // limit
        
        return jsonify({
            'courses': courses_list,
            'page': page,
            'limit': limit,
            'total_pages': total_pages,
            'total_courses': total_courses
        })
    except Exception as e:
        return jsonify({'error': str(e)}), 500
    finally:
        conn.close()

def parse_lessons_only(html):
    import re
    lessons_list = []
    a_tags = re.findall(r'(<a\s+[^>]*href=["\']https://www\.mindluster\.com/lesson/(\d+)-video["\'][^>]*>)', html)
    for a_tag, lesson_id in a_tags:
        title_match = re.search(r'title=["\']([^"\']+)["\']', a_tag)
        title_val = title_match.group(1) if title_match else "Lesson Video"
        lessons_list.append({
            'id': int(lesson_id),
            'title': title_val,
            'url': f"https://www.mindluster.com/lesson/{lesson_id}-video"
        })
    return lessons_list

@app.route('/api/course/<int:course_id>')
def get_course(course_id):
    if not os.path.exists(DB_NAME):
        return jsonify({'error': 'Database not found'}), 404
        
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        cursor.execute("""
            SELECT id, title, url, category, lessons_count, rating_value, rating_count, youtube_embed_url, image_url, description, lessons_json
            FROM courses
            WHERE id = ?
        """, (course_id,))
        row = cursor.fetchone()
        
        if not row:
            return jsonify({'error': 'Course not found'}), 404
            
        course_data = dict(row)
        
        # Resolve lessons details on-the-fly if missing in DB
        if not course_data.get('lessons_json'):
            try:
                # Import fetch_page dynamically to avoid circular reference
                from scraper import fetch_page
                url = course_data['url']
                html = fetch_page(url)
                if html != "404":
                    lessons_list = parse_lessons_only(html)
                    import json
                    lessons_json = json.dumps(lessons_list) if lessons_list else None
                    lessons_count = len(lessons_list)
                    
                    cursor.execute("""
                        UPDATE courses 
                        SET lessons_json = ?, lessons_count = ?
                        WHERE id = ?
                    """, (lessons_json, lessons_count, course_id))
                    conn.commit()
                    
                    course_data['lessons_json'] = lessons_json
                    course_data['lessons_count'] = lessons_count
            except Exception as e:
                print(f"Error resolving course lessons on-the-fly: {e}")
                
        return jsonify(course_data)
    except Exception as e:
        return jsonify({'error': str(e)}), 500
    finally:
        conn.close()

def init_lesson_videos_db():
    conn = sqlite3.connect(DB_NAME)
    cursor = conn.cursor()
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS lesson_videos (
        lesson_id INTEGER PRIMARY KEY,
        video_id TEXT,
        resolved_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
    """)
    conn.commit()
    conn.close()

init_lesson_videos_db()

@app.route('/api/lesson_video/<int:lesson_id>')
def get_lesson_video(lesson_id):
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        # Check cache
        cursor.execute("SELECT video_id FROM lesson_videos WHERE lesson_id = ?", (lesson_id,))
        row = cursor.fetchone()
        if row:
            return jsonify({'lesson_id': lesson_id, 'video_id': row['video_id'], 'embed_url': f"https://www.youtube.com/embed/{row['video_id']}"})
        
        # Scrape and resolve live
        url = f"https://www.mindluster.com/lesson/{lesson_id}-video"
        import urllib.request
        import re
        
        req = urllib.request.Request(
            url,
            headers={
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
            }
        )
        with urllib.request.urlopen(req, timeout=10) as response:
            html = response.read().decode('utf-8', errors='ignore')
            
        # Match youtube embed URL
        match = re.search(r'youtube\.com/embed/([a-zA-Z0-9_-]+)', html)
        video_id = None
        if match:
            video_id = match.group(1)
        else:
            match2 = re.search(r'youtube\.com/watch\?v=([a-zA-Z0-9_-]+)', html)
            if match2:
                video_id = match2.group(1)
            else:
                match3 = re.search(r'youtube\.com/vi/([a-zA-Z0-9_-]+)', html)
                if match3:
                    video_id = match3.group(1)
                    
        if video_id:
            # Cache it
            cursor.execute("INSERT OR REPLACE INTO lesson_videos (lesson_id, video_id) VALUES (?, ?)", (lesson_id, video_id))
            conn.commit()
            return jsonify({'lesson_id': lesson_id, 'video_id': video_id, 'embed_url': f"https://www.youtube.com/embed/{video_id}"})
            
        return jsonify({'error': 'YouTube video embed not found'}), 404
        
    except Exception as e:
        return jsonify({'error': str(e)}), 500
    finally:
        conn.close()

if __name__ == '__main__':
    # Static directory creation
    os.makedirs('static', exist_ok=True)
    app.run(debug=True, host='0.0.0.0', port=5000)
