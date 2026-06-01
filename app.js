// Global State
const state = {
    currentPage: 1,
    searchQuery: '',
    selectedCategory: 'All',
    totalCourses: 0,
    totalPages: 0
};

// In-memory Course database loaded from static files
let allCourses = [];

// DOM Elements
const elements = {
    categoriesContainer: document.getElementById('categories-container'),
    totalBadgeCount: document.getElementById('total-badge-count'),
    searchInput: document.getElementById('search-input'),
    clearSearch: document.getElementById('clear-search'),
    courseGrid: document.getElementById('course-grid'),
    gridLoader: document.getElementById('grid-loader'),
    emptyState: document.getElementById('empty-state'),
    activeCategoryTitle: document.getElementById('active-category-title'),
    resultsMetaText: document.getElementById('results-meta-text'),
    prevPageBtn: document.getElementById('prev-page'),
    nextPageBtn: document.getElementById('next-page'),
    pageNumbersContainer: document.getElementById('page-numbers-container'),
    paginationFooter: document.getElementById('pagination-footer'),
    
    // Sync Panel
    syncPulse: document.getElementById('sync-pulse'),
    syncText: document.getElementById('sync-text'),
    syncProgressDetails: document.getElementById('sync-progress-details'),
    syncProgressBar: document.getElementById('sync-progress-bar'),
    
    // Hero Stats
    statCoursesCount: document.getElementById('stat-courses-count'),
    statCategoryCount: document.getElementById('stat-category-count'),
    
    // Modal Details
    courseModal: document.getElementById('course-modal'),
    closeModalBtn: document.getElementById('close-modal'),
    modalVideoIframe: document.getElementById('modal-video-iframe'),
    modalCategory: document.getElementById('modal-category'),
    modalRating: document.getElementById('modal-rating'),
    modalRatingCount: document.getElementById('modal-rating-count'),
    modalTitle: document.getElementById('modal-title'),
    modalLessonsCount: document.getElementById('modal-lessons-count'),
    modalDescription: document.getElementById('modal-description'),
    modalExternalLink: document.getElementById('modal-external-link')
};

// Initialize Application
document.addEventListener('DOMContentLoaded', () => {
    setupEventListeners();
    updateBookmarksBadge();
    loadStaticDatabase();
});

let syncIntervalId = null;
let wasSyncing = false;

// Load static database files
async function loadStaticDatabase() {
    elements.courseGrid.style.opacity = '0.4';
    elements.gridLoader.style.display = 'flex';
    elements.emptyState.style.display = 'none';
    elements.paginationFooter.style.display = 'none';

    try {
        // 1. Fetch and update stats / sync status
        await updateSyncStatus();
        
        // 2. Load categories and courses
        await loadCoursesAndCategories();
        
    } catch (err) {
        console.error('Error loading database files:', err);
        elements.gridLoader.style.display = 'none';
        elements.courseGrid.style.opacity = '1';
        elements.emptyState.style.display = 'block';
        elements.emptyState.querySelector('h3').textContent = "Failed to load database";
        elements.emptyState.querySelector('p').textContent = "Please make sure the scraper has run and generated data files.";
    }
}

// Fetch stats, calculate percentage, set pulsing style and poll if syncing
async function updateSyncStatus() {
    try {
        let stats = null;
        
        // Try loading live stats from backend API if running
        try {
            const apiRes = await fetch('/api/stats');
            if (apiRes.ok) {
                stats = await apiRes.json();
            }
        } catch (e) {
            // Ignore API fetch error, fallback to stats.json
        }
        
        if (!stats) {
            const statsRes = await fetch('data/stats.json');
            stats = await statsRes.json();
        }
        
        const scraped = stats.total_scraped || 0;
        const total = stats.total_catalog || 0;
        const percent = total > 0 ? Math.min(100, (scraped / total) * 100) : 0;
        
        elements.syncProgressBar.style.width = `${percent}%`;
        elements.syncProgressDetails.textContent = `${scraped.toLocaleString()} / ${total.toLocaleString()} (${percent.toFixed(1)}%)`;
        elements.statCoursesCount.textContent = scraped.toLocaleString();
        
        const isSyncing = stats.is_syncing || (scraped < total);
        
        if (isSyncing) {
            wasSyncing = true;
            elements.syncPulse.classList.add('syncing');
            elements.syncText.textContent = `Syncing... (${percent.toFixed(1)}%)`;
            
            if (!syncIntervalId) {
                syncIntervalId = setInterval(updateSyncStatus, 5000);
            }
        } else {
            elements.syncPulse.classList.remove('syncing');
            elements.syncText.textContent = 'Database Synced';
            
            if (syncIntervalId) {
                clearInterval(syncIntervalId);
                syncIntervalId = null;
            }
            
            // If it was syncing and now finished, reload to fetch all completed courses
            if (wasSyncing) {
                wasSyncing = false;
                await loadCoursesAndCategories();
            }
        }
    } catch (err) {
        console.error('Error fetching syncing status:', err);
    }
}

// Load courses and categories (API endpoints first, then static json)
async function loadCoursesAndCategories() {
    try {
        let categories = null;
        let courses = null;
        
        // Try loading live dataset from Flask backend
        try {
            const catRes = await fetch('/api/categories');
            if (catRes.ok) {
                categories = await catRes.json();
            }
            const coursesRes = await fetch('/api/courses?limit=100000');
            if (coursesRes.ok) {
                const data = await coursesRes.json();
                courses = data.courses;
            }
        } catch (e) {
            // Ignore API fetch error, fallback to static JSON files
        }
        
        if (!categories) {
            const catRes = await fetch('data/categories.json');
            categories = await catRes.json();
        }
        if (!courses) {
            const coursesRes = await fetch('data/courses.json');
            courses = await coursesRes.json();
        }
        
        allCourses = courses;
        renderCategoriesUI(categories);
        filterAndRenderCourses();
    } catch (err) {
        console.error('Error loading courses and categories:', err);
        throw err;
    }
}

// Setup Event Listeners
function setupEventListeners() {
    // Search input (debounced)
    elements.searchInput.addEventListener('input', debounce((e) => {
        state.searchQuery = e.target.value;
        state.currentPage = 1;
        
        if (state.searchQuery) {
            elements.clearSearch.style.display = 'block';
        } else {
            elements.clearSearch.style.display = 'none';
        }
        
        filterAndRenderCourses();
    }, 300));

    // Clear search
    elements.clearSearch.addEventListener('click', () => {
        elements.searchInput.value = '';
        state.searchQuery = '';
        elements.clearSearch.style.display = 'none';
        state.currentPage = 1;
        filterAndRenderCourses();
    });

    // Pagination actions
    elements.prevPageBtn.addEventListener('click', () => {
        if (state.currentPage > 1) {
            state.currentPage--;
            filterAndRenderCourses();
        }
    });

    elements.nextPageBtn.addEventListener('click', () => {
        if (state.currentPage < state.totalPages) {
            state.currentPage++;
            filterAndRenderCourses();
        }
    });

    // Sidebar Bookmarks Button
    const navBookmarks = document.getElementById('nav-bookmarks');
    if (navBookmarks) {
        navBookmarks.addEventListener('click', () => {
            selectCategory('Bookmarked', navBookmarks);
        });
    }

    // Modal Close actions
    elements.closeModalBtn.addEventListener('click', closeModal);
    elements.courseModal.addEventListener('click', (e) => {
        if (e.target === elements.courseModal) {
            closeModal();
        }
    });

    // Handle Escape Key for Modal
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            closeModal();
        }
    });
}

// Render dynamic category sidebar items
function renderCategoriesUI(categories) {
    elements.statCategoryCount.textContent = categories.length;
    
    const allBtn = document.getElementById('cat-all');
    const totalCount = categories.reduce((acc, cat) => acc + cat.count, 0);
    elements.totalBadgeCount.textContent = totalCount.toLocaleString();
    
    // Clear previous dynamically added categories
    const dynamicItems = elements.categoriesContainer.querySelectorAll('.category-item:not(#cat-all)');
    dynamicItems.forEach(item => item.remove());
    
    categories.forEach(cat => {
        const btn = document.createElement('button');
        btn.className = `category-item ${state.selectedCategory === cat.name ? 'active' : ''}`;
        btn.setAttribute('data-category', cat.name);
        
        let icon = 'fa-solid fa-book';
        const nameLower = cat.name.toLowerCase();
        if (nameLower.includes('programming')) icon = 'fa-solid fa-code';
        else if (nameLower.includes('design')) icon = 'fa-solid fa-palette';
        else if (nameLower.includes('marketing')) icon = 'fa-solid fa-bullhorn';
        else if (nameLower.includes('business')) icon = 'fa-solid fa-briefcase';
        else if (nameLower.includes('science')) icon = 'fa-solid fa-flask';
        else if (nameLower.includes('language')) icon = 'fa-solid fa-language';
        else if (nameLower.includes('software')) icon = 'fa-solid fa-laptop-code';
        else if (nameLower.includes('medical')) icon = 'fa-solid fa-house-medical';
        else if (nameLower.includes('engineering')) icon = 'fa-solid fa-gear';
        else if (nameLower.includes('math')) icon = 'fa-solid fa-calculator';
        
        btn.innerHTML = `
            <i class="${icon}"></i>
            <span class="name">${cat.name}</span>
            <span class="badge">${cat.count.toLocaleString()}</span>
        `;
        
        btn.addEventListener('click', () => selectCategory(cat.name, btn));
        elements.categoriesContainer.appendChild(btn);
    });
    
    allBtn.addEventListener('click', () => selectCategory('All', allBtn));
}

// Category Selection Actions
function selectCategory(category, activeBtn) {
    document.querySelectorAll('.category-item').forEach(btn => {
        btn.classList.remove('active');
    });
    activeBtn.classList.add('active');
    
    state.selectedCategory = category;
    state.currentPage = 1;
    
    if (category === 'Bookmarked') {
        elements.activeCategoryTitle.textContent = 'My Bookmarks';
    } else {
        elements.activeCategoryTitle.textContent = category === 'All' ? 'All Courses' : category;
    }
    
    filterAndRenderCourses();
}

// Client-side In-memory Course Filter & Slicer
function filterAndRenderCourses() {
    elements.courseGrid.style.opacity = '0.4';
    elements.gridLoader.style.display = 'flex';
    elements.emptyState.style.display = 'none';
    elements.paginationFooter.style.display = 'none';
    
    // 1. Filter by Category / Bookmarks
    let filtered = allCourses;
    if (state.selectedCategory === 'Bookmarked') {
        const bookmarks = getBookmarks();
        filtered = allCourses.filter(c => bookmarks.includes(Number(c.id)));
    } else if (state.selectedCategory !== 'All') {
        filtered = allCourses.filter(c => c.category === state.selectedCategory);
    }
    
    // 2. Filter by Search Query
    if (state.searchQuery) {
        const query = state.searchQuery.toLowerCase();
        filtered = filtered.filter(c => 
            c.title.toLowerCase().includes(query) || 
            (c.category && c.category.toLowerCase().includes(query)) ||
            c.id.toString().includes(query)
        );
    }
    
    const totalFiltered = filtered.length;
    state.totalCourses = totalFiltered;
    state.totalPages = Math.ceil(totalFiltered / 12);
    
    elements.gridLoader.style.display = 'none';
    elements.courseGrid.style.opacity = '1';
    
    elements.resultsMetaText.textContent = `Showing ${(totalFiltered === 0 ? 0 : (state.currentPage - 1) * 12 + 1)} - ${Math.min(state.currentPage * 12, totalFiltered)} of ${totalFiltered.toLocaleString()} results`;
    
    if (totalFiltered === 0) {
        elements.courseGrid.innerHTML = '';
        elements.emptyState.style.display = 'block';
        return;
    }
    
    // 3. Slice array for pagination page
    const startIdx = (state.currentPage - 1) * 12;
    const pageSlice = filtered.slice(startIdx, startIdx + 12);
    
    renderCourseGrid(pageSlice);
    renderPaginationUI();
    elements.paginationFooter.style.display = 'flex';
}

// Render Card List HTML
function renderCourseGrid(courses) {
    elements.courseGrid.innerHTML = '';
    
    courses.forEach(course => {
        const card = document.createElement('div');
        card.className = 'course-card';
        card.setAttribute('data-id', course.id);
        
        const image = course.image_url || 'https://www.mindluster.com/assets/images/course_placeholder.jpg';
        const rating = course.rating_value ? course.rating_value.toFixed(1) : '4.5';
        const lessons = course.lessons_count || 12;
        card.setAttribute('data-lessons-count', lessons);
        
        const percent = getCourseProgressPercent(course.id, lessons);
        let progressHTML = '';
        if (percent > 0) {
            progressHTML = `
                <div class="card-progress-bar-wrapper">
                    <div class="card-progress-bar-fill" style="width: ${percent}%;"></div>
                </div>
            `;
        }
        
        card.innerHTML = `
            <div class="card-thumbnail-wrapper">
                <img src="${image}" alt="${course.title}" loading="lazy">
                <div class="play-overlay">
                    <div class="play-icon-btn">
                        <i class="fa-solid fa-play"></i>
                    </div>
                </div>
                <span class="card-badge">${course.category || 'Course'}</span>
                <button class="card-bookmark-btn ${isBookmarked(course.id) ? 'active' : ''}" data-id="${course.id}" title="Bookmark Course">
                    <i class="fa-solid fa-bookmark"></i>
                </button>
            </div>
            <div class="card-info">
                <div class="card-meta">
                    <span class="card-rating">
                        <i class="fa-solid fa-star"></i> ${rating}
                    </span>
                    <span>ID: ${course.id}</span>
                </div>
                <h3 class="card-title" title="${course.title}">${course.title}</h3>
                <div class="card-footer">
                    <div class="lesson-badge">
                        <i class="fa-regular fa-circle-play"></i>
                        <span>${lessons} Lessons</span>
                    </div>
                    <span class="free-pill">Free</span>
                </div>
            </div>
            ${progressHTML}
        `;
        
        // Bookmark toggle
        const bookmarkBtn = card.querySelector('.card-bookmark-btn');
        if (bookmarkBtn) {
            bookmarkBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                toggleBookmark(course.id);
            });
        }
        
        card.addEventListener('click', () => openCourseModal(course.id));
        elements.courseGrid.appendChild(card);
    });
}

// Open Overlay Detailed Course Modal locally
async function openCourseModal(courseId) {
    let course = allCourses.find(c => Number(c.id) === Number(courseId));
    if (!course) return;
    
    // Try fetching full details (with lessons_json) from the API on-demand
    try {
        const detailRes = await fetch(`/api/course/${courseId}`);
        if (detailRes.ok) {
            const fullCourse = await detailRes.json();
            // Merge full details back into in-memory array
            const index = allCourses.findIndex(c => Number(c.id) === Number(courseId));
            if (index !== -1) {
                allCourses[index] = fullCourse;
            }
            course = fullCourse;
        }
    } catch (e) {
        // Ignore and fallback to already loaded in-memory course (e.g. on GitHub Pages)
    }
    
    // Populate modal data
    elements.modalTitle.textContent = course.title;
    elements.modalCategory.textContent = course.category || 'Course';
    elements.modalRating.textContent = course.rating_value ? course.rating_value.toFixed(1) : '4.5';
    elements.modalRatingCount.textContent = `(${course.rating_count || 32})`;
    elements.modalLessonsCount.textContent = `${course.lessons_count || 0} Lessons`;
    elements.modalDescription.textContent = course.description || 'No description available for this course.';
    elements.modalExternalLink.setAttribute('href', course.url);
    
    // Dynamic parsed lessons from database
    let parsedLessons = [];
    if (course.lessons_json) {
        try {
            parsedLessons = JSON.parse(course.lessons_json);
        } catch (e) {
            console.error("Error parsing lessons_json:", e);
        }
    }

    // Handle Video Player embed
    if (course.youtube_embed_url) {
        elements.modalVideoIframe.src = course.youtube_embed_url;
        elements.modalVideoIframe.style.display = 'block';
    } else if (parsedLessons && parsedLessons.length > 0 && parsedLessons[0].video_id) {
        elements.modalVideoIframe.src = `https://www.youtube.com/embed/${parsedLessons[0].video_id}`;
        elements.modalVideoIframe.style.display = 'block';
    } else {
        elements.modalVideoIframe.src = '';
        elements.modalVideoIframe.style.display = 'none';
    }
    
    // Syllabus Checklist & Personal Progress Tracker
    const totalLessons = course.lessons_count || 0;
    const syllabusList = document.getElementById('modal-syllabus-list');
    const progressWrapper = document.getElementById('modal-personal-progress-wrapper');
    
    if (totalLessons > 0) {
        progressWrapper.style.display = 'block';
        syllabusList.innerHTML = '';
        
        const completed = getCourseProgress(course.id);
        
        for (let i = 0; i < totalLessons; i++) {
            const item = document.createElement('div');
            item.className = 'syllabus-item';
            const isCompleted = completed.includes(i);
            
            const hasLessonData = parsedLessons && parsedLessons[i];
            const lessonTitle = hasLessonData ? parsedLessons[i].title : `Lesson ${i + 1}: Video Lecture`;
            const lessonUrl = hasLessonData ? parsedLessons[i].url : course.url;
            
            // Extract lesson ID and pre-scraped video_id
            let lessonId = null;
            if (hasLessonData && parsedLessons[i].id) {
                lessonId = parsedLessons[i].id;
            } else if (lessonUrl) {
                const idMatch = lessonUrl.match(/\/lesson\/(\d+)-video/);
                if (idMatch) {
                    lessonId = parseInt(idMatch[1]);
                }
            }
            const preScrapedVideoId = hasLessonData && parsedLessons[i].video_id ? parsedLessons[i].video_id : null;
            
            item.innerHTML = `
                <label class="checkbox-container">
                    <input type="checkbox" ${isCompleted ? 'checked' : ''} data-index="${i}">
                    <span class="checkmark">
                        <i class="fa-solid fa-check"></i>
                    </span>
                    <span class="lesson-text" title="${lessonTitle}">${lessonTitle}</span>
                </label>
                <div class="lesson-actions">
                    <button class="lesson-play-btn" title="Play lesson directly">
                        <i class="fa-solid fa-play"></i>
                    </button>
                    <a href="${lessonUrl}" target="_blank" class="lesson-external-btn" title="Open Lesson on MindLuster">
                        <i class="fa-solid fa-arrow-up-right-from-square"></i>
                    </a>
                </div>
            `;
            
            // Play lesson on-site
            const playBtn = item.querySelector('.lesson-play-btn');
            if (playBtn) {
                playBtn.addEventListener('click', async () => {
                    syllabusList.querySelectorAll('.syllabus-item').forEach(s => s.classList.remove('playing'));
                    item.classList.add('playing');
                    
                    // 1. Play pre-scraped video instantly if present
                    if (preScrapedVideoId) {
                        elements.modalVideoIframe.src = `https://www.youtube.com/embed/${preScrapedVideoId}?autoplay=1`;
                        elements.modalVideoIframe.style.display = 'block';
                        return;
                    }
                    
                    // 2. Play using Flask API resolver if lessonId is present
                    if (lessonId) {
                        const playIcon = playBtn.querySelector('i');
                        const originalClass = playIcon.className;
                        playIcon.className = 'fa-solid fa-spinner fa-spin';
                        
                        try {
                            const apiRes = await fetch(`/api/lesson_video/${lessonId}`);
                            if (apiRes.ok) {
                                const data = await apiRes.json();
                                if (data.video_id) {
                                    elements.modalVideoIframe.src = `https://www.youtube.com/embed/${data.video_id}?autoplay=1`;
                                    elements.modalVideoIframe.style.display = 'block';
                                    playIcon.className = originalClass;
                                    return;
                                }
                            }
                        } catch (e) {
                            console.warn("Dynamic video ID lookup failed:", e);
                        }
                        playIcon.className = originalClass;
                    }
                    
                    // 3. Fallback: Open original lesson in a new tab if running purely statically
                    window.open(lessonUrl, '_blank');
                });
            }
            
            const checkbox = item.querySelector('input[type="checkbox"]');
            checkbox.addEventListener('change', (e) => {
                let currentCompleted = getCourseProgress(course.id);
                const idx = Number(e.target.getAttribute('data-index'));
                
                if (e.target.checked) {
                    if (!currentCompleted.includes(idx)) {
                        currentCompleted.push(idx);
                    }
                } else {
                    currentCompleted = currentCompleted.filter(c => c !== idx);
                }
                
                saveCourseProgress(course.id, currentCompleted);
                
                const percent = getCourseProgressPercent(course.id, totalLessons);
                document.getElementById('modal-progress-percent').textContent = `${percent}%`;
                document.getElementById('modal-progress-bar-fill').style.width = `${percent}%`;
            });
            
            syllabusList.appendChild(item);
        }
        
        const percent = getCourseProgressPercent(course.id, totalLessons);
        document.getElementById('modal-progress-percent').textContent = `${percent}%`;
        document.getElementById('modal-progress-bar-fill').style.width = `${percent}%`;
    } else {
        progressWrapper.style.display = 'none';
        syllabusList.innerHTML = '<div class="no-syllabus-msg">No structured syllabus available for this course.</div>';
    }
    
    // Show modal element
    elements.courseModal.style.display = 'flex';
    document.body.style.overflow = 'hidden';
}

// Close Modal
function closeModal() {
    elements.courseModal.style.display = 'none';
    elements.modalVideoIframe.src = '';
    document.body.style.overflow = '';
}

// LocalStorage Library Helpers
function getBookmarks() {
    try {
        const bookmarks = localStorage.getItem('bookmarked_courses');
        return bookmarks ? JSON.parse(bookmarks).map(Number) : [];
    } catch (e) {
        return [];
    }
}

function saveBookmarks(bookmarks) {
    localStorage.setItem('bookmarked_courses', JSON.stringify(bookmarks));
    updateBookmarksBadge();
}

function isBookmarked(courseId) {
    return getBookmarks().includes(Number(courseId));
}

function toggleBookmark(courseId) {
    const id = Number(courseId);
    let bookmarks = getBookmarks();
    if (bookmarks.includes(id)) {
        bookmarks = bookmarks.filter(b => b !== id);
    } else {
        bookmarks.push(id);
    }
    saveBookmarks(bookmarks);
    
    document.querySelectorAll(`.card-bookmark-btn[data-id="${id}"]`).forEach(btn => {
        btn.classList.toggle('active', bookmarks.includes(id));
    });
    
    if (state.selectedCategory === 'Bookmarked') {
        filterAndRenderCourses();
    }
}

function updateBookmarksBadge() {
    const count = getBookmarks().length;
    const badge = document.getElementById('bookmarks-badge-count');
    if (badge) {
        badge.textContent = count;
    }
}

function getCourseProgress(courseId) {
    try {
        const progress = localStorage.getItem(`course_progress_${courseId}`);
        return progress ? JSON.parse(progress).map(Number) : [];
    } catch (e) {
        return [];
    }
}

function saveCourseProgress(courseId, completedIndices) {
    localStorage.setItem(`course_progress_${courseId}`, JSON.stringify(completedIndices));
    updateCardProgressBar(courseId);
}

function getCourseProgressPercent(courseId, lessonsCount) {
    if (!lessonsCount || lessonsCount === 0) return 0;
    const completed = getCourseProgress(courseId);
    const validCompleted = completed.filter(idx => idx >= 0 && idx < lessonsCount);
    return Math.round((validCompleted.length / lessonsCount) * 100);
}

function updateCardProgressBar(courseId) {
    const card = document.querySelector(`.course-card[data-id="${courseId}"]`);
    if (card) {
        const lessonsCount = Number(card.getAttribute('data-lessons-count')) || 0;
        const percent = getCourseProgressPercent(courseId, lessonsCount);
        let bar = card.querySelector('.card-progress-bar-fill');
        let wrapper = card.querySelector('.card-progress-bar-wrapper');
        
        if (percent > 0) {
            if (!wrapper) {
                wrapper = document.createElement('div');
                wrapper.className = 'card-progress-bar-wrapper';
                wrapper.innerHTML = `<div class="card-progress-bar-fill" style="width: ${percent}%;"></div>`;
                card.appendChild(wrapper);
            } else {
                bar = wrapper.querySelector('.card-progress-bar-fill');
                if (bar) bar.style.width = `${percent}%`;
            }
        } else if (wrapper) {
            wrapper.remove();
        }
    }
}

// Render Pagination Elements
function renderPaginationUI() {
    elements.prevPageBtn.disabled = state.currentPage === 1;
    elements.nextPageBtn.disabled = state.currentPage === state.totalPages;
    elements.pageNumbersContainer.innerHTML = '';
    
    const range = 1;
    const pages = [];
    
    for (let i = 1; i <= state.totalPages; i++) {
        if (i === 1 || i === state.totalPages || (i >= state.currentPage - range && i <= state.currentPage + range)) {
            pages.push(i);
        } else if (pages[pages.length - 1] !== '...') {
            pages.push('...');
        }
    }
    
    pages.forEach(p => {
        const btn = document.createElement('button');
        if (p === '...') {
            btn.className = 'page-btn dots';
            btn.textContent = '...';
            btn.disabled = true;
        } else {
            btn.className = `page-btn ${state.currentPage === p ? 'active' : ''}`;
            btn.textContent = p;
            btn.addEventListener('click', () => {
                state.currentPage = p;
                filterAndRenderCourses();
            });
        }
        elements.pageNumbersContainer.appendChild(btn);
    });
}

// Helper Debounce Function
function debounce(func, wait) {
    let timeout;
    return function executedFunction(...args) {
        const later = () => {
            clearTimeout(timeout);
            func(...args);
        };
        clearTimeout(timeout);
        timeout = setTimeout(later, wait);
    };
}
