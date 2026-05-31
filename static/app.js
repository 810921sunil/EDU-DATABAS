// Global State
const state = {
    currentPage: 1,
    searchQuery: '',
    selectedCategory: 'All',
    totalCourses: 0,
    totalPages: 0,
    isSyncing: false,
    syncInterval: null
};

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
    
    // Refresh course card bookmark buttons on screen
    document.querySelectorAll(`.card-bookmark-btn[data-id="${id}"]`).forEach(btn => {
        btn.classList.toggle('active', bookmarks.includes(id));
    });
    
    // If we are on My Bookmarks view, we should reload courses since one was removed
    if (state.selectedCategory === 'Bookmarked') {
        fetchCourses();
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
    fetchStats();
    fetchCategories();
    fetchCourses();
    
    // Start polling sync stats
    state.syncInterval = setInterval(fetchStats, 3000);
});

// Setup Listeners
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
        
        fetchCourses();
    }, 400));

    // Clear search
    elements.clearSearch.addEventListener('click', () => {
        elements.searchInput.value = '';
        state.searchQuery = '';
        elements.clearSearch.style.display = 'none';
        state.currentPage = 1;
        fetchCourses();
    });

    // Pagination actions
    elements.prevPageBtn.addEventListener('click', () => {
        if (state.currentPage > 1) {
            state.currentPage--;
            fetchCourses();
        }
    });

    elements.nextPageBtn.addEventListener('click', () => {
        if (state.currentPage < state.totalPages) {
            state.currentPage++;
            fetchCourses();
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

// Fetch Sync Stats
async function fetchStats() {
    try {
        const response = await fetch('/api/stats');
        const stats = await response.json();
        
        if (stats.error) return;
        
        // Update Live Sync Panel UI
        const scraped = stats.total_scraped || 0;
        const total = stats.total_catalog || 1;
        const percent = Math.min(100, Math.round((scraped / total) * 100));
        
        elements.syncProgressBar.style.width = `${percent}%`;
        elements.syncProgressDetails.textContent = `${scraped.toLocaleString()} / ${total.toLocaleString()}`;
        
        // Update hero numbers
        elements.statCoursesCount.textContent = scraped.toLocaleString();
        
        if (stats.is_syncing) {
            elements.syncPulse.className = 'pulse-dot syncing';
            elements.syncText.textContent = `Syncing... (${percent}%)`;
        } else {
            elements.syncPulse.className = 'pulse-dot';
            elements.syncText.textContent = 'Database Synced';
            // Stop polling if syncing is complete
            if (state.syncInterval && !stats.is_syncing && total > 0 && scraped === total) {
                clearInterval(state.syncInterval);
                state.syncInterval = null;
            }
        }
    } catch (err) {
        console.error('Error fetching sync stats:', err);
    }
}

// Fetch Category Filter Navigation List
async function fetchCategories() {
    try {
        const response = await fetch('/api/categories');
        const categories = await response.json();
        
        elements.statCategoryCount.textContent = categories.length;
        
        // Keep "All" button
        const allBtn = document.getElementById('cat-all');
        
        // Compute total scraped courses
        const totalCount = categories.reduce((acc, cat) => acc + cat.count, 0);
        elements.totalBadgeCount.textContent = totalCount.toLocaleString();
        
        // Clear previous dynamically added categories
        const dynamicItems = elements.categoriesContainer.querySelectorAll('.category-item:not(#cat-all)');
        dynamicItems.forEach(item => item.remove());
        
        // Append Category Buttons
        categories.forEach(cat => {
            const btn = document.createElement('button');
            btn.className = `category-item ${state.selectedCategory === cat.name ? 'active' : ''}`;
            btn.setAttribute('data-category', cat.name);
            
            // Icon assignment based on category name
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
        
        // Category selection for "All"
        allBtn.addEventListener('click', () => selectCategory('All', allBtn));
        
    } catch (err) {
        console.error('Error fetching categories:', err);
    }
}

// Select Category Actions
function selectCategory(category, activeBtn) {
    // Toggle active state classes across all category list options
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
    
    fetchCourses();
}

// Fetch Paginated Course Details
async function fetchCourses() {
    elements.courseGrid.style.opacity = '0.4';
    elements.gridLoader.style.display = 'flex';
    elements.emptyState.style.display = 'none';
    elements.paginationFooter.style.display = 'none';
    
    try {
        let url = `/api/courses?page=${state.currentPage}&limit=12&search=${encodeURIComponent(state.searchQuery)}`;
        
        if (state.selectedCategory === 'Bookmarked') {
            const bookmarks = getBookmarks();
            if (bookmarks.length === 0) {
                elements.gridLoader.style.display = 'none';
                elements.courseGrid.style.opacity = '1';
                elements.courseGrid.innerHTML = '';
                elements.emptyState.style.display = 'block';
                elements.resultsMetaText.textContent = 'Showing 0 results';
                return;
            }
            url += `&ids=${bookmarks.join(',')}`;
        } else if (state.selectedCategory !== 'All') {
            url += `&category=${encodeURIComponent(state.selectedCategory)}`;
        }
        
        const response = await fetch(url);
        const data = await response.json();
        
        elements.gridLoader.style.display = 'none';
        elements.courseGrid.style.opacity = '1';
        
        state.totalPages = data.total_pages;
        state.totalCourses = data.total_courses;
        
        elements.resultsMetaText.textContent = `Showing ${(data.courses.length === 0 ? 0 : (state.currentPage - 1) * 12 + 1)} - ${Math.min(state.currentPage * 12, state.totalCourses)} of ${state.totalCourses.toLocaleString()} results`;
        
        if (data.courses.length === 0) {
            elements.courseGrid.innerHTML = '';
            elements.emptyState.style.display = 'block';
            return;
        }
        
        renderCourseGrid(data.courses);
        renderPaginationUI();
        elements.paginationFooter.style.display = 'flex';
        
    } catch (err) {
        elements.gridLoader.style.display = 'none';
        elements.courseGrid.style.opacity = '1';
        console.error('Error fetching courses list:', err);
    }
}

// Render Card List HTML
function renderCourseGrid(courses) {
    elements.courseGrid.innerHTML = '';
    
    courses.forEach(course => {
        const card = document.createElement('div');
        card.className = 'course-card';
        card.setAttribute('data-id', course.id);
        
        // Thumbnail placeholder helper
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
                <span class="card-badge">${course.category}</span>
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
        
        // Add bookmark button click listener to stop card click event propagation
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

// Open Overlay Detailed Course Modal lookup
async function openCourseModal(courseId) {
    try {
        const response = await fetch(`/api/course/${courseId}`);
        const course = await response.json();
        
        if (course.error) return;
        
        // Populate modal data
        elements.modalTitle.textContent = course.title;
        elements.modalCategory.textContent = course.category;
        elements.modalRating.textContent = course.rating_value ? course.rating_value.toFixed(1) : '4.5';
        elements.modalRatingCount.textContent = `(${course.rating_count || 32})`;
        elements.modalLessonsCount.textContent = `${course.lessons_count || 0} Lessons`;
        elements.modalDescription.textContent = course.description || 'No description available for this course.';
        elements.modalExternalLink.setAttribute('href', course.url);
        
        // Handle Video Player embed
        if (course.youtube_embed_url) {
            elements.modalVideoIframe.src = course.youtube_embed_url;
            elements.modalVideoIframe.style.display = 'block';
        } else {
            // Fallback default Youtube search if embed is missing
            const searchSlug = encodeURIComponent(course.title + ' tutorial');
            elements.modalVideoIframe.src = `https://www.youtube.com/embed?listType=search&list=${searchSlug}`;
            elements.modalVideoIframe.style.display = 'block';
        }
        
        // Syllabus Checklist & Personal Progress Tracker
        const totalLessons = course.lessons_count || 0;
        const syllabusList = document.getElementById('modal-syllabus-list');
        const progressWrapper = document.getElementById('modal-personal-progress-wrapper');
        
        // Dynamic parsed lessons from database
        let parsedLessons = [];
        if (course.lessons_json) {
            try {
                parsedLessons = JSON.parse(course.lessons_json);
            } catch (e) {
                console.error("Error parsing lessons_json:", e);
            }
        }
        
        if (totalLessons > 0) {
            progressWrapper.style.display = 'block';
            syllabusList.innerHTML = '';
            
            const completed = getCourseProgress(course.id);
            
            for (let i = 0; i < totalLessons; i++) {
                const item = document.createElement('div');
                item.className = 'syllabus-item';
                const isCompleted = completed.includes(i);
                
                // Get dynamic lesson details if available
                const hasLessonData = parsedLessons && parsedLessons[i];
                const lessonTitle = hasLessonData ? parsedLessons[i].title : `Lesson ${i + 1}: Video Lecture`;
                const lessonUrl = hasLessonData ? parsedLessons[i].url : course.url;
                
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
                
                // Attach click handler to play the lesson video on-site
                const playBtn = item.querySelector('.lesson-play-btn');
                if (playBtn) {
                    playBtn.addEventListener('click', () => {
                        // Toggle visual playing active state
                        syllabusList.querySelectorAll('.syllabus-item').forEach(s => s.classList.remove('playing'));
                        item.classList.add('playing');
                        
                        // Load and play the search result in iframe
                        const searchSlug = encodeURIComponent(lessonTitle);
                        elements.modalVideoIframe.src = `https://www.youtube.com/embed?listType=search&list=${searchSlug}&autoplay=1`;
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
        document.body.style.overflow = 'hidden'; // Stop background scrolling
        
    } catch (err) {
        console.error('Error opening course details modal:', err);
    }
}

// Close Modal cleanup
function closeModal() {
    elements.courseModal.style.display = 'none';
    elements.modalVideoIframe.src = ''; // Force stop player iframe
    document.body.style.overflow = '';
}

// Render Pagination Elements
function renderPaginationUI() {
    elements.prevPageBtn.disabled = state.currentPage === 1;
    elements.nextPageBtn.disabled = state.currentPage === state.totalPages;
    elements.pageNumbersContainer.innerHTML = '';
    
    // Logic for page numbers: show active page, active-1, active+1, boundary pages and dots
    const range = 1; // Number of page buttons to show left and right of current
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
                fetchCourses();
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
