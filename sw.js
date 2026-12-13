<<<<<<< HEAD
// ============================================
// PrepTrack - Service Worker
// Caches assets for offline use
// ============================================

const CACHE_NAME = 'preptrack-v74';

// Core assets to cache on install
const PRECACHE_ASSETS = [
  '/',
  '/pages/dashboard.html',
  '/pages/exam.html',
  '/pages/results.html',
  '/pages/profile.html',
  '/pages/login.html',
  '/pages/register.html',
  '/pages/resources.html',
  '/pages/past-questions.html',
  '/pages/contact.html',
  '/pages/courses.html',
  '/pages/attendance.html',
  '/pages/campus-tour.html',
  '/css/style.css?v=32',
  '/css/dashboard.css?v=12',
  '/css/responsive.css',
  '/css/footer.css?v=6',
  '/css/courses.css',
  '/css/attendance.css',
  '/css/materials.css?v=11',
  '/js/app.js?v=8',
  '/js/auth.js?v=12',
  '/js/document-utils.js?v=1',
  '/js/document-reader.js?v=1',
  '/js/academic-profile.js?v=1',
  '/js/lecturer-dashboard.js?v=1',
  '/js/supabase.js?v=6',
  '/js/supabase-attendance.js?v=2',
  '/js/exam.js',
  '/js/results.js',
  '/js/profile.js?v=7',
  '/js/dashboard.js',
  '/js/courses.js',
  '/js/attendance.js?v=2',
  '/js/materials.js?v=13',
  '/js/campus-map-tab.js?v=2',
  '/assets/gm.jpeg',
  '/assets/technoidfix.jpeg',
  '/icons/LOGO.PNG',
  '/manifest.json'
];

// --- Install: Pre-cache all core assets ---
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => {
      return cache.addAll(PRECACHE_ASSETS).catch(() => {
        // Don't fail install if some assets are missing
      });
    })
  );
  self.skipWaiting();
});

// --- Activate: Clean up old caches ---
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(cacheNames => {
      return Promise.all(
        cacheNames
          .filter(name => name !== CACHE_NAME)
          .map(name => caches.delete(name))
      );
    })
  );
  self.clients.claim();
});

// --- Fetch: Network-first for HTML, Cache-first for static assets ---
self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);

  // Skip non-GET and cross-origin requests (e.g. Supabase API)
  if (request.method !== 'GET' || url.origin !== location.origin) {
    return;
  }

  // HTML pages: Network first, fall back to cache
  if (request.headers.get('Accept') && request.headers.get('Accept').includes('text/html')) {
    event.respondWith(
      fetch(request)
        .then(response => {
          const clone = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(request, clone));
          return response;
        })
        .catch(() => caches.match(request).then(cached => cached || caches.match('/pages/dashboard.html')))
    );
    return;
  }

  // Static assets: Cache first, then network
  event.respondWith(
    caches.match(request).then(cached => {
      if (cached) return cached;

      return fetch(request).then(response => {
        if (!response || response.status !== 200 || response.type !== 'basic') {
          return response;
        }
        const clone = response.clone();
        caches.open(CACHE_NAME).then(cache => cache.put(request, clone));
        return response;
      });
    })
  );
});
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});
=======
// ============================================
// PrepTrack - Service Worker
// Caches assets for offline use
// ============================================

const CACHE_NAME = 'preptrack-v81';

// Core assets to cache on install
const PRECACHE_ASSETS = [
  '/',
  '/pages/dashboard.html',
  '/pages/exam.html',
  '/pages/results.html',
  '/pages/profile.html',
  '/pages/login.html',
  '/pages/register.html',
  '/pages/resources.html',
  '/pages/past-questions.html',
  '/pages/contact.html',
  '/pages/courses.html',
  '/pages/attendance.html',
  '/pages/campus-tour.html',
  '/css/style.css?v=33',
  '/css/dashboard.css?v=12',
  '/css/responsive.css',
  '/css/footer.css?v=6',
  '/css/courses.css',
  '/css/attendance.css',
  '/css/materials.css?v=11',
  '/js/app.js?v=9',
  '/js/auth.js?v=12',
  '/js/document-utils.js?v=1',
  '/js/document-reader.js?v=1',
  '/js/academic-profile.js?v=1',
  '/js/lecturer-dashboard.js?v=1',
  '/js/supabase.js?v=6',
  '/js/supabase-attendance.js?v=2',
  '/js/exam.js',
  '/js/report-pdf.js?v=2',
  '/js/print-report.js?v=2',
  '/js/results.js?v=3',
  '/js/profile.js?v=10',
  '/js/dashboard.js',
  '/js/courses.js',
  '/js/attendance.js?v=2',
  '/js/materials.js?v=13',
  '/js/campus-map-tab.js?v=2',
  '/assets/gm.jpeg',
  '/assets/technoidfix.jpeg',
  '/icons/LOGO.PNG',
  '/manifest.json',
  '/pages/ta.html',
  '/js/ta.js?v=1',
  '/js/ta-link.js?v=1',
  '/js/install.js?v=1',
  '/icons/icon-192.png'
];

// --- Install: Pre-cache all core assets ---
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => {
      return cache.addAll(PRECACHE_ASSETS).catch(() => {
        // Don't fail install if some assets are missing
      });
    })
  );
  self.skipWaiting();
});

// --- Activate: Clean up old caches ---
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(cacheNames => {
      return Promise.all(
        cacheNames
          .filter(name => name !== CACHE_NAME)
          .map(name => caches.delete(name))
      );
    })
  );
  self.clients.claim();
});

// --- Fetch: Network-first for HTML, Cache-first for static assets ---
self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);

  // Skip non-GET and cross-origin requests (e.g. Supabase API)
  if (request.method !== 'GET' || url.origin !== location.origin) {
    return;
  }

  // HTML pages: Network first, fall back to cache
  if (request.headers.get('Accept') && request.headers.get('Accept').includes('text/html')) {
    event.respondWith(
      fetch(request)
        .then(response => {
          const clone = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(request, clone));
          return response;
        })
        .catch(() => caches.match(request).then(cached => cached || caches.match('/pages/dashboard.html')))
    );
    return;
  }

  // Static assets: Cache first, then network
  event.respondWith(
    caches.match(request).then(cached => {
      if (cached) return cached;

      return fetch(request).then(response => {
        if (!response || response.status !== 200 || response.type !== 'basic') {
          return response;
        }
        const clone = response.clone();
        caches.open(CACHE_NAME).then(cache => cache.put(request, clone));
        return response;
      });
    })
  );
});
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});
>>>>>>> aedbf24 (Add TA feature, PWA icons, and DB migrations)
