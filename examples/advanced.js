/**
 * Advanced examples - Authentication, Stealth, Rate Limiting, Click Tracking
 */

const NavTreeCrawler = require('../src/crawler');

// ============================================================
// Example 1: Authenticated Crawl (Login-protected site)
// ============================================================
async function crawlAuthenticatedSite() {
  const crawler = new NavTreeCrawler({
    baseUrl: 'https://dashboard.example.com',
    outputDir: './authenticated-crawl',
    maxDepth: 4,
    maxPages: 50,

    // Option A: Provide cookies directly
    cookies: [
      {
        name: 'session_id',
        value: 'your-session-token-here',
        domain: '.example.com',
        path: '/',
        httpOnly: true,
        secure: true,
      },
      {
        name: 'auth_token',
        value: 'jwt-token-here',
        domain: '.example.com',
        path: '/',
      }
    ],

    // Option B: Load cookies from a file (e.g., exported from browser)
    // cookiesFile: './cookies.json',

    // Add authorization headers
    extraHeaders: {
      'Authorization': 'Bearer your-api-token',
      'X-Custom-Header': 'custom-value',
    },

    // Set localStorage items (useful for SPAs that store auth in localStorage)
    localStorage: {
      'auth_token': 'your-token',
      'user_preferences': JSON.stringify({ theme: 'dark' }),
    },

    // Set sessionStorage items
    sessionStorage: {
      'temp_session': 'session-data',
    },
  });

  await crawler.crawl();
  await crawler.generateReport();
}

// ============================================================
// Example 2: Stealth Mode (Avoid bot detection)
// ============================================================
async function crawlWithStealth() {
  const crawler = new NavTreeCrawler({
    baseUrl: 'https://protected-site.example.com',
    outputDir: './stealth-crawl',
    maxDepth: 3,
    maxPages: 30,

    // Stealth mode is ON by default, but you can configure:
    stealth: true,

    // Custom user agent (mimic a real browser)
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',

    // Combine with rate limiting to appear more human-like
    randomDelay: [2000, 5000], // 2-5 seconds between requests

    // Larger viewport (bots often use small viewports)
    viewport: { width: 1920, height: 1080 },
  });

  await crawler.crawl();
  await crawler.generateReport();
}

// ============================================================
// Example 3: Rate Limiting (Be polite to servers)
// ============================================================
async function crawlWithRateLimiting() {
  const crawler = new NavTreeCrawler({
    baseUrl: 'https://example.com',
    outputDir: './rate-limited-crawl',
    maxDepth: 5,
    maxPages: 100,

    // Option A: Fixed delay between requests
    requestDelay: 1000, // 1 second between each request

    // Option B: Random delay (more human-like, avoids rate limit detection)
    // randomDelay: [500, 2000], // Random 0.5-2 seconds

    // If using randomDelay, requestDelay is ignored
    randomDelay: [1000, 3000], // 1-3 seconds, randomized
  });

  await crawler.crawl();
  await crawler.generateReport();
}

// ============================================================
// Example 4: Click Tracking (SPAs and JS-heavy sites)
// ============================================================
async function crawlSPAWithClickTracking() {
  const crawler = new NavTreeCrawler({
    baseUrl: 'https://spa.example.com',
    outputDir: './spa-crawl',
    maxDepth: 4,
    maxPages: 50,

    // Click tracking is ON by default
    clickTracking: true,

    // How long to wait for navigation after clicking
    clickNavigationTimeout: 5000, // 5 seconds

    // Extra wait time for SPA transitions/animations
    additionalWait: 1500,

    // Custom clickable selectors (beyond default buttons)
    clickableSelectors: [
      'button:not([disabled])',
      '[role="button"]',
      '[onclick]',
      '[data-href]',
      '[data-link]',
      '[data-nav]',
      '.clickable',
      '[tabindex="0"]',
      // Add app-specific selectors:
      '.nav-item',
      '.menu-trigger',
      '[data-action="navigate"]',
    ],

    // SPA-specific CTA selectors
    ctaSelectors: [
      'nav a',
      '[role="navigation"] a',
      'a[href^="/"]', // Client-side routes only
      '.sidebar-link',
    ],
  });

  await crawler.crawl();
  await crawler.generateReport();
}

// ============================================================
// Example 5: Full Featured (Everything combined)
// ============================================================
async function crawlFullFeatured() {
  const crawler = new NavTreeCrawler({
    baseUrl: 'https://app.example.com',
    outputDir: './full-featured-crawl',
    maxDepth: 5,
    maxPages: 100,

    // Authentication
    cookies: [
      { name: 'session', value: 'abc123', domain: '.example.com', path: '/' }
    ],
    extraHeaders: {
      'Authorization': 'Bearer token',
    },
    localStorage: {
      'user_id': '12345',
    },

    // Stealth
    stealth: true,
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',

    // Rate limiting
    randomDelay: [1500, 4000],

    // Click tracking
    clickTracking: true,
    clickNavigationTimeout: 6000,
    additionalWait: 2000,

    // Viewport
    viewport: { width: 1440, height: 900 },

    // Domain scope
    sameDomainOnly: true,
    includeSubdomains: true,

    // Custom selectors for this specific app
    ctaSelectors: [
      'nav a',
      '.main-nav a',
      '.sidebar a',
      'a[href^="/"]',
    ],
    excludeSelectors: [
      'a[href*="logout"]',
      'a[href*="settings"]',
      '.admin-only',
    ],
    clickableSelectors: [
      'button.nav-button',
      '[data-navigate]',
      '.accordion-trigger',
    ],
  });

  const tree = await crawler.crawl();
  await crawler.generateReport();

  // You can also analyze the tree programmatically
  console.log('\n📊 Crawl Statistics:');
  console.log(`   Total pages: ${countNodes(tree)}`);
  console.log(`   Max depth reached: ${getMaxDepth(tree)}`);
  console.log(`   Click-navigated pages: ${countByType(tree, 'click')}`);
  console.log(`   Link-navigated pages: ${countByType(tree, 'link')}`);
}

// Helper functions for tree analysis
function countNodes(node) {
  if (!node) return 0;
  return 1 + (node.children || []).reduce((sum, child) => sum + countNodes(child), 0);
}

function getMaxDepth(node) {
  if (!node) return 0;
  if (!node.children || node.children.length === 0) return node.depth;
  return Math.max(...node.children.map(getMaxDepth));
}

function countByType(node, type) {
  if (!node) return 0;
  const isType = node.ctaType === type ? 1 : 0;
  return isType + (node.children || []).reduce((sum, child) => sum + countByType(child, type), 0);
}

// Run one of the examples
// crawlAuthenticatedSite().catch(console.error);
// crawlWithStealth().catch(console.error);
// crawlWithRateLimiting().catch(console.error);
// crawlSPAWithClickTracking().catch(console.error);
crawlFullFeatured().catch(console.error);
