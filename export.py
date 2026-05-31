import sqlite3
import csv
import json
import argparse
import sys
import os

DB_NAME = "mindluster_data.db"

def export_to_csv(filename):
    conn = sqlite3.connect(DB_NAME)
    cursor = conn.cursor()
    try:
        cursor.execute("SELECT * FROM courses ORDER BY id")
        rows = cursor.fetchall()
        
        # Get column names
        column_names = [description[0] for description in cursor.description]
        
        with open(filename, 'w', encoding='utf-8', newline='') as f:
            writer = csv.writer(f)
            writer.writerow(column_names)
            writer.writerows(rows)
            
        print(f"Successfully exported {len(rows)} courses to CSV: {filename}")
    except Exception as e:
        print(f"Error exporting to CSV: {e}")
    finally:
        conn.close()

def export_to_json(filename):
    conn = sqlite3.connect(DB_NAME)
    conn.row_factory = sqlite3.Row  # Returns dict-like rows
    cursor = conn.cursor()
    try:
        cursor.execute("SELECT * FROM courses ORDER BY id")
        rows = cursor.fetchall()
        
        data = [dict(row) for row in rows]
        
        with open(filename, 'w', encoding='utf-8') as f:
            json.dump(data, f, indent=4, ensure_ascii=False)
            
        print(f"Successfully exported {len(rows)} courses to JSON: {filename}")
    except Exception as e:
        print(f"Error exporting to JSON: {e}")
    finally:
        conn.close()

def main():
    parser = argparse.ArgumentParser(description="Export scraped MindLuster courses data")
    parser.add_argument("--format", choices=['csv', 'json', 'all'], default='all', help="Output format")
    parser.add_argument("--output", type=str, default=None, help="Output file base name (without extension)")
    args = parser.parse_args()

    if not os.path.exists(DB_NAME):
        print(f"Error: Database {DB_NAME} not found. Please scrape data first.")
        sys.exit(1)
        
    base_name = args.output or "mindluster_details"
    
    if args.format in ['csv', 'all']:
        export_to_csv(f"{base_name}.csv")
    if args.format in ['json', 'all']:
        export_to_json(f"{base_name}.json")

if __name__ == "__main__":
    main()
