from flask import Flask, jsonify, request, send_from_directory
import sqlite3
import os

app = Flask(__name__, static_folder='static', static_url_path='')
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
        
        is_running = pending > 0
        
        return jsonify({
            'total_scraped': total_scraped,
            'total_catalog': total_catalog,
            'completed': completed,
            'failed': failed,
            'pending': pending,
            'is_syncing': is_running,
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
            
        return jsonify(dict(row))
    except Exception as e:
        return jsonify({'error': str(e)}), 500
    finally:
        conn.close()

if __name__ == '__main__':
    # Static directory creation
    os.makedirs('static', exist_ok=True)
    app.run(debug=True, host='0.0.0.0', port=5000)
