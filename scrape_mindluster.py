import urllib.request
import xml.etree.ElementTree as ET
import csv
import re
import os

def parse_url(url):
    # Pattern: https://www.mindluster.com/certificate/(\d+)/(.+?)-video
    # or sometimes just certificate/(\d+)
    match = re.search(r'certificate/(\d+)/(.+?)-video', url)
    if match:
        course_id = match.group(1)
        slug = match.group(2)
        # Convert slug to a readable title (e.g. React-Projects-Workshops -> React Projects Workshops)
        title = slug.replace('-', ' ').strip()
        return course_id, title
    
    match_simple = re.search(r'certificate/(\d+)', url)
    if match_simple:
        course_id = match_simple.group(1)
        return course_id, f"Course {course_id}"
        
    return None, None

def main():
    sitemap_url = "https://www.mindluster.com/sitemap/cer_course.xml"
    output_file = "mindluster_courses.csv"
    
    print(f"Fetching sitemap from {sitemap_url}...")
    try:
        req = urllib.request.Request(
            sitemap_url, 
            headers={'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'}
        )
        with urllib.request.urlopen(req) as response:
            xml_data = response.read()
    except Exception as e:
        print(f"Error fetching online sitemap: {e}")
        print("Attempting to use cached sitemap file...")
        # Fallback to cached file from steps directory
        cached_path = r"C:\Users\user\.gemini\antigravity\brain\271baca6-65d3-4b99-8568-51ba6fc8959d\.system_generated\steps\30\content.md"
        if os.path.exists(cached_path):
            with open(cached_path, 'r', encoding='utf-8') as f:
                content = f.read()
                # Find start of XML
                xml_start = content.find("<?xml")
                if xml_start != -1:
                    xml_data = content[xml_start:].encode('utf-8')
                else:
                    print("Could not parse XML from cached file.")
                    return
        else:
            print("Cached file not found.")
            return

    is_dummy = False
    print("Parsing XML data...")
    try:
        root = ET.fromstring(xml_data)
    except Exception as e:
        print(f"XML Parsing error: {e}")
        # Try regex search on XML as backup if it's malformed
        urls = re.findall(r'<loc>(https://www.mindluster.com/certificate/\d+.*?)</loc>', xml_data.decode('utf-8', errors='ignore'))
        if not urls:
            return
        # Mimic root element list for downstream loop
        class DummyElement:
            def __init__(self, text):
                self.text = text
        class DummyRoot:
            def findall(self, tag):
                # Ignore tag namespace and just return loc texts
                return [DummyElement(url) for url in urls]
        root = DummyRoot()
        is_dummy = True

    courses = []
    
    # Handle both normal ET parsing and our DummyRoot regex backup
    if is_dummy:
        # If it's a DummyRoot
        loc_elements = root.findall('')
    else:
        # Standard ElementTree parsing (sitemaps have namespace)
        namespaces = {'ns': 'http://www.sitemaps.org/schemas/sitemap/0.9'}
        loc_elements = root.findall('.//ns:loc', namespaces)
        # If namespace lookup fails, try finding without namespaces
        if not loc_elements:
            loc_elements = root.findall('.//loc')

    print(f"Found {len(loc_elements)} URLs. Extracting metadata...")
    for elem in loc_elements:
        url = elem.text.strip() if elem.text else ""
        if "certificate/" in url:
            course_id, title = parse_url(url)
            if course_id:
                courses.append({
                    'id': course_id,
                    'title': title,
                    'url': url
                })
                
    # Sort courses by ID numerically
    courses.sort(key=lambda x: int(x['id']) if x['id'].isdigit() else 999999)

    print(f"Writing {len(courses)} courses to {output_file}...")
    with open(output_file, mode='w', encoding='utf-8', newline='') as f:
        fieldnames = ['id', 'title', 'url']
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        for course in courses:
            writer.writerow(course)
            
    print("Successfully completed!")

if __name__ == "__main__":
    main()
