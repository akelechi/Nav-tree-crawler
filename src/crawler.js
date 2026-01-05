const { chromium } = require('playwright-extra');
const stealth = require('puppeteer-extra-plugin-stealth')();
const fs = require('fs-extra');
const path = require('path');
const crypto = require('crypto');

// Apply stealth plugin to avoid bot detection
chromium.use(stealth);

class NavTreeCrawler {
  constructor(options = {}) {
    this.options = {
      // Starting URL
      baseUrl: options.baseUrl || '',
      
      // Output directory for screenshots
      outputDir: options.outputDir || './screenshots',
      
      // Max depth to crawl (prevents infinite recursion)
      maxDepth: options.maxDepth || 5,
      
      // Max pages to crawl (safety limit)
      maxPages: options.maxPages || 100,
      
      // Selectors to identify CTAs/navigation elements
      ctaSelectors: options.ctaSelectors || [
        'nav a',
        'header a',
        '[role="navigation"] a',
        'a[href]:not([href^="mailto:"]):not([href^="tel:"]):not([href^="#"]):not([href^="javascript:"])',
        'button',
        '[role="button"]',
        '[onclick]',
        '.btn',
        '.button',
      ],
      
      // Selectors to exclude (login, external, etc.)
      excludeSelectors: options.excludeSelectors || [
        'a[href*="login"]',
        'a[href*="logout"]',
        'a[href*="signin"]',
        'a[href*="signup"]',
        'a[rel="external"]',
      ],
      
      // Wait strategy after navigation
      waitUntil: options.waitUntil || 'networkidle',
      
      // Additional wait time after page load (ms)
      additionalWait: options.additionalWait || 500,
      
      // Viewport size
      viewport: options.viewport || { width: 1920, height: 1080 },
      
      // Screenshot options
      screenshotOptions: options.screenshotOptions || {
        fullPage: true,
        type: 'png',
      },
      
      // Stay on same domain only
      sameDomainOnly: options.sameDomainOnly !== false,
      
      // Include subdomains
      includeSubdomains: options.includeSubdomains || false,

      // ============ NEW: Authentication Options ============
      // Cookies to inject (array of cookie objects)
      cookies: options.cookies || [],
      
      // Local storage items to set
      localStorage: options.localStorage || {},
      
      // Session storage items to set
      sessionStorage: options.sessionStorage || {},
      
      // HTTP headers to add (e.g., Authorization)
      extraHeaders: options.extraHeaders || {},
      
      // Path to a cookies JSON file
      cookiesFile: options.cookiesFile || null,

      // ============ NEW: Stealth Options ============
      // Enable stealth mode (default: true)
      stealth: options.stealth !== false,
      
      // User agent override
      userAgent: options.userAgent || null,

      // ============ NEW: Rate Limiting Options ============
      // Delay between page navigations (ms)
      requestDelay: options.requestDelay || 0,
      
      // Random delay range [min, max] in ms (adds randomness to avoid patterns)
      randomDelay: options.randomDelay || null, // e.g., [500, 2000]
      
      // Max concurrent pages (for future parallel support)
      concurrency: options.concurrency || 1,

      // ============ NEW: Click Tracking Options ============
      // Enable click tracking for JS-only navigation
      clickTracking: options.clickTracking !== false,
      
      // Timeout to wait for navigation after click (ms)
      clickNavigationTimeout: options.clickNavigationTimeout || 5000,
      
      // Selectors specifically for clickable elements (non-link buttons, etc.)
      clickableSelectors: options.clickableSelectors || [
        'button:not([disabled])',
        '[role="button"]',
        '[onclick]',
        '[data-href]',
        '[data-link]',
        '[data-nav]',
        '.clickable',
        '[tabindex="0"]',
      ],
      
      ...options,
    };

    this.visited = new Set();
    this.visitedContent = new Set(); // Content hash for SPA detection
    this.pageCount = 0;
    this.tree = null;
    this.browser = null;
    this.context = null;
  }

  /**
   * Sleep for specified milliseconds
   */
  sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  /**
   * Get delay (fixed or random)
   */
  getDelay() {
    if (this.options.randomDelay) {
      const [min, max] = this.options.randomDelay;
      return Math.floor(Math.random() * (max - min + 1)) + min;
    }
    return this.options.requestDelay;
  }

  /**
   * Apply rate limiting delay
   */
  async applyRateLimit() {
    const delay = this.getDelay();
    if (delay > 0) {
      console.log(`  ⏳ Rate limit: waiting ${delay}ms`);
      await this.sleep(delay);
    }
  }

  /**
   * Normalize URL for deduplication
   */
  normalizeUrl(url) {
    try {
      const parsed = new URL(url);
      // Remove trailing slash, hash, and common tracking params
      parsed.hash = '';
      ['utm_source', 'utm_medium', 'utm_campaign', 'ref', 'fbclid', 'gclid'].forEach(param => {
        parsed.searchParams.delete(param);
      });
      let normalized = parsed.toString();
      if (normalized.endsWith('/')) {
        normalized = normalized.slice(0, -1);
      }
      return normalized;
    } catch {
      return url;
    }
  }

  /**
   * Generate content hash for SPA state detection
   */
  async getContentHash(page) {
    const content = await page.evaluate(() => {
      // Get main content area, excluding dynamic elements
      const body = document.body.cloneNode(true);
      // Remove scripts, styles, and common dynamic elements
      body.querySelectorAll('script, style, noscript, iframe, [data-dynamic]').forEach(el => el.remove());
      return body.innerText.trim().slice(0, 5000); // First 5000 chars
    });
    return crypto.createHash('md5').update(content).digest('hex');
  }

  /**
   * Check if URL is within crawl scope
   */
  isInScope(url) {
    try {
      const base = new URL(this.options.baseUrl);
      const target = new URL(url);

      // Must be http/https
      if (!['http:', 'https:'].includes(target.protocol)) {
        return false;
      }

      if (this.options.sameDomainOnly) {
        if (this.options.includeSubdomains) {
          // Allow subdomains
          return target.hostname === base.hostname || 
                 target.hostname.endsWith('.' + base.hostname);
        } else {
          // Exact domain match
          return target.hostname === base.hostname;
        }
      }

      return true;
    } catch {
      return false;
    }
  }

  /**
   * Generate a safe folder name from URL hostname
   */
  static urlToFolderName(url) {
    try {
      const parsed = new URL(url);
      // Convert hostname to safe folder name (e.g., "example.com" -> "example_com")
      const safeName = parsed.hostname
        .replace(/^www\./, '') // Remove www. prefix
        .replace(/\./g, '_')   // Replace dots with underscores
        .replace(/[^a-zA-Z0-9_-]/g, ''); // Remove any other unsafe characters
      return `screenshots_${safeName}`;
    } catch {
      return 'screenshots';
    }
  }

  /**
   * Generate a safe filename from URL
   */
  urlToFilename(url, depth, index, suffix = '') {
    const parsed = new URL(url);
    const pathPart = parsed.pathname
      .replace(/^\/|\/$/g, '')
      .replace(/\//g, '_')
      .replace(/[^a-zA-Z0-9_-]/g, '') || 'home';
    
    const hash = crypto.createHash('md5').update(url + suffix).digest('hex').slice(0, 8);
    return `d${depth}_${index.toString().padStart(3, '0')}_${pathPart}_${hash}.png`;
  }

  /**
   * Load cookies from file
   */
  async loadCookiesFromFile(filepath) {
    try {
      const cookies = await fs.readJson(filepath);
      return Array.isArray(cookies) ? cookies : [];
    } catch (error) {
      console.log(`  ⚠️  Could not load cookies from ${filepath}: ${error.message}`);
      return [];
    }
  }

  /**
   * Set up authentication (cookies, localStorage, headers)
   */
  async setupAuth(context, page) {
    // Load cookies from file if specified
    let cookies = [...this.options.cookies];
    if (this.options.cookiesFile) {
      const fileCookies = await this.loadCookiesFromFile(this.options.cookiesFile);
      cookies = [...cookies, ...fileCookies];
    }

    // Add cookies
    if (cookies.length > 0) {
      await context.addCookies(cookies);
      console.log(`  🍪 Added ${cookies.length} cookies`);
    }

    // Set extra headers
    if (Object.keys(this.options.extraHeaders).length > 0) {
      await context.setExtraHTTPHeaders(this.options.extraHeaders);
      console.log(`  📋 Set ${Object.keys(this.options.extraHeaders).length} extra headers`);
    }

    // Set localStorage and sessionStorage (need to navigate first)
    const hasStorage = Object.keys(this.options.localStorage).length > 0 || 
                       Object.keys(this.options.sessionStorage).length > 0;
    
    if (hasStorage) {
      // Navigate to base URL first to set storage
      await page.goto(this.options.baseUrl, { waitUntil: 'domcontentloaded' });
      
      await page.evaluate(({ local, session }) => {
        Object.entries(local).forEach(([key, value]) => {
          localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
        });
        Object.entries(session).forEach(([key, value]) => {
          sessionStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
        });
      }, { local: this.options.localStorage, session: this.options.sessionStorage });
      
      console.log(`  💾 Set localStorage/sessionStorage items`);
    }
  }

  /**
   * Find all CTA elements on the current page (including clickable elements)
   */
  async findCTAs(page) {
    const ctas = await page.evaluate(({ selectors, excludeSelectors, clickableSelectors, clickTracking }) => {
      const elements = new Map(); // Use Map to track unique elements
      const results = [];

      // Helper to check if element is visible
      const isVisible = (el) => {
        const rect = el.getBoundingClientRect();
        const style = window.getComputedStyle(el);
        if (rect.width === 0 || rect.height === 0) return false;
        if (style.display === 'none' || style.visibility === 'hidden') return false;
        if (parseFloat(style.opacity) === 0) return false;
        return true;
      };

      // Helper to get unique selector for element
      const getSelector = (el, index) => {
        if (el.id) return `#${el.id}`;
        if (el.className && typeof el.className === 'string') {
          const classes = el.className.trim().split(/\s+/).slice(0, 2).join('.');
          if (classes) return `${el.tagName.toLowerCase()}.${classes}`;
        }
        return `${el.tagName.toLowerCase()}[data-crawl-index="${index}"]`;
      };

      // Find link elements
      selectors.forEach(selector => {
        try {
          document.querySelectorAll(selector).forEach(el => {
            if (!elements.has(el)) elements.set(el, 'link');
          });
        } catch (e) {}
      });

      // Find clickable elements (if click tracking enabled)
      if (clickTracking) {
        clickableSelectors.forEach(selector => {
          try {
            document.querySelectorAll(selector).forEach(el => {
              if (!elements.has(el)) elements.set(el, 'clickable');
            });
          } catch (e) {}
        });
      }

      // Filter out excluded elements
      const excluded = new Set();
      excludeSelectors.forEach(selector => {
        try {
          document.querySelectorAll(selector).forEach(el => excluded.add(el));
        } catch (e) {}
      });

      let index = 0;
      elements.forEach((type, el) => {
        if (excluded.has(el)) return;
        if (!isVisible(el)) return;

        // Mark element for later retrieval
        el.setAttribute('data-crawl-index', index.toString());

        let href = el.getAttribute('href');
        const dataHref = el.getAttribute('data-href') || el.getAttribute('data-link');
        const isButton = el.tagName === 'BUTTON' || el.getAttribute('role') === 'button';
        const hasOnclick = el.hasAttribute('onclick') || el._onclick;
        
        // Resolve href
        if (href) {
          try {
            href = new URL(href, window.location.href).toString();
          } catch {
            href = null;
          }
        } else if (dataHref) {
          try {
            href = new URL(dataHref, window.location.href).toString();
          } catch {
            href = null;
          }
        }

        // Determine if this is a clickable-only element (no href)
        const isClickOnly = !href && (isButton || hasOnclick || type === 'clickable');

        results.push({
          href,
          text: (el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 100),
          tagName: el.tagName,
          type: isClickOnly ? 'click' : 'link',
          selector: getSelector(el, index),
          index,
          rect: el.getBoundingClientRect(),
        });

        index++;
      });

      return results;
    }, { 
      selectors: this.options.ctaSelectors, 
      excludeSelectors: this.options.excludeSelectors,
      clickableSelectors: this.options.clickableSelectors,
      clickTracking: this.options.clickTracking,
    });

    // Deduplicate by href (for link types)
    const seen = new Set();
    const filtered = [];
    
    for (const cta of ctas) {
      if (cta.type === 'click') {
        // Always include clickable elements (dedupe by selector)
        if (!seen.has(cta.selector)) {
          seen.add(cta.selector);
          filtered.push(cta);
        }
      } else if (cta.href) {
        // Dedupe links by href
        if (!seen.has(cta.href)) {
          seen.add(cta.href);
          filtered.push(cta);
        }
      }
    }

    return filtered;
  }

  /**
   * Click an element and detect navigation
   */
  async clickAndDetectNavigation(page, cta, currentUrl) {
    const beforeUrl = page.url();
    const beforeHash = await this.getContentHash(page);

    try {
      // Set up navigation promise (may or may not trigger)
      const navigationPromise = page.waitForNavigation({ 
        timeout: this.options.clickNavigationTimeout,
        waitUntil: this.options.waitUntil,
      }).catch(() => null);

      // Click the element
      const element = await page.$(`[data-crawl-index="${cta.index}"]`);
      if (!element) {
        console.log(`    ⚠️  Element not found: ${cta.selector}`);
        return { navigated: false, newUrl: null };
      }

      await element.click();
      
      // Wait for potential navigation
      await navigationPromise;
      
      // Additional wait for SPA transitions
      await this.sleep(this.options.additionalWait);

      const afterUrl = page.url();
      const afterHash = await this.getContentHash(page);

      // Detect if navigation occurred
      const urlChanged = afterUrl !== beforeUrl;
      const contentChanged = afterHash !== beforeHash;

      if (urlChanged || contentChanged) {
        return { 
          navigated: true, 
          newUrl: afterUrl,
          contentHash: afterHash,
        };
      }

      return { navigated: false, newUrl: null };
    } catch (error) {
      console.log(`    ⚠️  Click failed: ${error.message}`);
      return { navigated: false, newUrl: null };
    }
  }

  /**
   * Take a full-page screenshot
   */
  async takeScreenshot(page, url, depth, index, suffix = '') {
    const filename = this.urlToFilename(url, depth, index, suffix);
    const filepath = path.join(this.options.outputDir, filename);
    
    await page.screenshot({
      ...this.options.screenshotOptions,
      path: filepath,
    });

    return { filename, filepath };
  }

  /**
   * Crawl a single page and recursively crawl its CTAs
   */
  async crawlPage(page, url, depth = 0, parentNode = null, contentHash = null) {
    const normalizedUrl = this.normalizeUrl(url);

    // Check limits
    if (depth > this.options.maxDepth) {
      console.log(`  ⚠️  Max depth reached: ${url}`);
      return null;
    }
    if (this.pageCount >= this.options.maxPages) {
      console.log(`  ⚠️  Max pages reached: ${url}`);
      return null;
    }

    // Check if already visited (by URL or content hash for SPAs)
    if (this.visited.has(normalizedUrl)) {
      console.log(`  ⏭️  Already visited URL: ${url}`);
      return null;
    }
    if (contentHash && this.visitedContent.has(contentHash)) {
      console.log(`  ⏭️  Already visited content (SPA): ${url}`);
      return null;
    }

    // Check scope
    if (!this.isInScope(url)) {
      console.log(`  🚫 Out of scope: ${url}`);
      return null;
    }

    // Apply rate limiting
    if (this.pageCount > 0) {
      await this.applyRateLimit();
    }

    // Mark as visited
    this.visited.add(normalizedUrl);
    this.pageCount++;

    console.log(`\n${'  '.repeat(depth)}📄 [${this.pageCount}] Crawling: ${url}`);

    // Navigate to page (if not already there from click)
    const currentUrl = page.url();
    if (this.normalizeUrl(currentUrl) !== normalizedUrl) {
      try {
        await page.goto(url, { 
          waitUntil: this.options.waitUntil,
          timeout: 30000,
        });
        
        if (this.options.additionalWait > 0) {
          await this.sleep(this.options.additionalWait);
        }
      } catch (error) {
        console.log(`  ❌ Navigation failed: ${error.message}`);
        return null;
      }
    }

    // Get content hash for SPA detection
    const pageContentHash = contentHash || await this.getContentHash(page);
    this.visitedContent.add(pageContentHash);

    // Take screenshot
    const screenshot = await this.takeScreenshot(page, url, depth, this.pageCount);
    console.log(`${'  '.repeat(depth)}📸 Screenshot: ${screenshot.filename}`);

    // Create tree node
    const node = {
      url,
      normalizedUrl,
      depth,
      screenshot: screenshot.filename,
      title: await page.title(),
      contentHash: pageContentHash,
      children: [],
    };

    // Find CTAs on this page
    const ctas = await this.findCTAs(page);
    const linkCtas = ctas.filter(c => c.type === 'link');
    const clickCtas = ctas.filter(c => c.type === 'click');
    console.log(`${'  '.repeat(depth)}🔗 Found ${linkCtas.length} links, ${clickCtas.length} clickable elements`);

    // Process link-based CTAs first
    for (const cta of linkCtas) {
      if (this.pageCount >= this.options.maxPages) break;
      
      const childNode = await this.crawlPage(page, cta.href, depth + 1, node);
      if (childNode) {
        childNode.ctaText = cta.text;
        childNode.ctaType = 'link';
        node.children.push(childNode);
      }
      
      // Navigate back to current page to continue with other CTAs
      try {
        await page.goto(url, { 
          waitUntil: this.options.waitUntil,
          timeout: 30000,
        });
        if (this.options.additionalWait > 0) {
          await this.sleep(this.options.additionalWait);
        }
      } catch (error) {
        console.log(`  ❌ Failed to return to ${url}: ${error.message}`);
        break;
      }
    }

    // Process click-based CTAs (if click tracking enabled)
    if (this.options.clickTracking) {
      for (const cta of clickCtas) {
        if (this.pageCount >= this.options.maxPages) break;

        console.log(`${'  '.repeat(depth)}🖱️  Clicking: "${cta.text || cta.selector}"`);
        
        // Re-find CTAs to ensure elements are fresh
        await page.goto(url, { waitUntil: this.options.waitUntil, timeout: 30000 });
        await this.sleep(this.options.additionalWait);
        await this.findCTAs(page); // Re-mark elements with data-crawl-index
        
        const result = await this.clickAndDetectNavigation(page, cta, url);
        
        if (result.navigated && result.newUrl) {
          // Check if this is new content
          if (!this.visitedContent.has(result.contentHash)) {
            const childNode = await this.crawlPage(
              page, 
              result.newUrl, 
              depth + 1, 
              node,
              result.contentHash
            );
            if (childNode) {
              childNode.ctaText = cta.text;
              childNode.ctaType = 'click';
              node.children.push(childNode);
            }
          }
        }

        // Return to current page
        try {
          await page.goto(url, { 
            waitUntil: this.options.waitUntil,
            timeout: 30000,
          });
          if (this.options.additionalWait > 0) {
            await this.sleep(this.options.additionalWait);
          }
        } catch (error) {
          console.log(`  ❌ Failed to return to ${url}: ${error.message}`);
          break;
        }
      }
    }

    return node;
  }

  /**
   * Main entry point - start crawling
   */
  async crawl(startUrl) {
    this.options.baseUrl = startUrl || this.options.baseUrl;

    if (!this.options.baseUrl) {
      throw new Error('No URL provided');
    }

    // Auto-generate output directory from URL if using default
    if (this.options.outputDir === './screenshots') {
      this.options.outputDir = './' + NavTreeCrawler.urlToFolderName(this.options.baseUrl);
    }

    // Ensure output directory exists
    await fs.ensureDir(this.options.outputDir);

    console.log('🚀 Starting NavTree Crawler v2.0');
    console.log(`   URL: ${this.options.baseUrl}`);
    console.log(`   Max Depth: ${this.options.maxDepth}`);
    console.log(`   Max Pages: ${this.options.maxPages}`);
    console.log(`   Stealth Mode: ${this.options.stealth ? 'ON' : 'OFF'}`);
    console.log(`   Click Tracking: ${this.options.clickTracking ? 'ON' : 'OFF'}`);
    console.log(`   Rate Limit: ${this.options.randomDelay ? `${this.options.randomDelay[0]}-${this.options.randomDelay[1]}ms` : `${this.options.requestDelay}ms`}`);
    console.log(`   Output: ${path.resolve(this.options.outputDir)}`);
    console.log('');

    // Launch browser with stealth
    const launchOptions = {
      headless: true,
    };

    this.browser = await chromium.launch(launchOptions);
    
    // Create context with optional user agent
    const contextOptions = {
      viewport: this.options.viewport,
    };
    
    if (this.options.userAgent) {
      contextOptions.userAgent = this.options.userAgent;
    }

    this.context = await this.browser.newContext(contextOptions);
    const page = await this.context.newPage();

    try {
      // Set up authentication
      await this.setupAuth(this.context, page);

      // Start crawling
      this.tree = await this.crawlPage(page, this.options.baseUrl);

      // Save tree structure
      const treePath = path.join(this.options.outputDir, 'tree.json');
      await fs.writeJson(treePath, this.tree, { spaces: 2 });

      // Save crawl metadata
      const metaPath = path.join(this.options.outputDir, 'metadata.json');
      await fs.writeJson(metaPath, {
        baseUrl: this.options.baseUrl,
        crawledAt: new Date().toISOString(),
        pageCount: this.pageCount,
        maxDepth: this.options.maxDepth,
        options: {
          stealth: this.options.stealth,
          clickTracking: this.options.clickTracking,
          sameDomainOnly: this.options.sameDomainOnly,
        }
      }, { spaces: 2 });

      console.log('\n✅ Crawl complete!');
      console.log(`   Pages crawled: ${this.pageCount}`);
      console.log(`   Tree saved to: ${treePath}`);

      return this.tree;
    } finally {
      await this.browser.close();
    }
  }

  /**
   * Generate an HTML report from the tree
   */
  async generateReport() {
    if (!this.tree) {
      throw new Error('No tree data. Run crawl() first.');
    }

    const renderNode = (node, indent = 0) => {
      if (!node) return '';
      
      const padding = indent * 20;
      const ctaTypeIcon = node.ctaType === 'click' ? '🖱️' : '🔗';
      
      let html = `
        <div class="node" style="margin-left: ${padding}px;">
          <div class="node-header">
            <span class="depth">D${node.depth}</span>
            <a href="${node.url}" target="_blank">${node.title || node.url}</a>
            ${node.ctaText ? `<span class="cta-text">${ctaTypeIcon} via "${node.ctaText}"</span>` : ''}
          </div>
          <a href="${node.screenshot}" target="_blank">
            <img src="${node.screenshot}" class="thumbnail" loading="lazy" />
          </a>
        </div>
      `;

      if (node.children && node.children.length > 0) {
        html += node.children.map(child => renderNode(child, indent + 1)).join('');
      }

      return html;
    };

    const html = `<!DOCTYPE html>
<html>
<head>
  <title>NavTree Crawler Report</title>
  <style>
    body { font-family: system-ui, sans-serif; padding: 20px; background: #f5f5f5; }
    h1 { color: #333; }
    .stats { background: #fff; padding: 15px; border-radius: 8px; margin-bottom: 20px; box-shadow: 0 2px 4px rgba(0,0,0,0.1); }
    .stats-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; margin-top: 10px; }
    .stat { background: #f8f9fa; padding: 10px; border-radius: 4px; }
    .stat-label { font-size: 12px; color: #666; }
    .stat-value { font-size: 18px; font-weight: bold; color: #333; }
    .node { background: #fff; padding: 10px; margin: 10px 0; border-radius: 8px; border-left: 3px solid #007bff; box-shadow: 0 1px 3px rgba(0,0,0,0.1); }
    .node-header { margin-bottom: 10px; }
    .depth { background: #007bff; color: white; padding: 2px 8px; border-radius: 4px; font-size: 12px; margin-right: 10px; }
    .cta-text { color: #666; font-size: 12px; margin-left: 10px; }
    .thumbnail { max-width: 300px; max-height: 200px; border: 1px solid #ddd; border-radius: 4px; margin-top: 10px; }
    a { color: #007bff; text-decoration: none; }
    a:hover { text-decoration: underline; }
    .legend { margin-top: 10px; font-size: 12px; color: #666; }
  </style>
</head>
<body>
  <h1>🌳 NavTree Crawler Report</h1>
  <div class="stats">
    <strong>Base URL:</strong> <a href="${this.options.baseUrl}" target="_blank">${this.options.baseUrl}</a>
    <div class="stats-grid">
      <div class="stat">
        <div class="stat-label">Pages Crawled</div>
        <div class="stat-value">${this.pageCount}</div>
      </div>
      <div class="stat">
        <div class="stat-label">Max Depth</div>
        <div class="stat-value">${this.options.maxDepth}</div>
      </div>
      <div class="stat">
        <div class="stat-label">Stealth Mode</div>
        <div class="stat-value">${this.options.stealth ? '✅' : '❌'}</div>
      </div>
      <div class="stat">
        <div class="stat-label">Click Tracking</div>
        <div class="stat-value">${this.options.clickTracking ? '✅' : '❌'}</div>
      </div>
    </div>
    <div class="legend">
      <strong>Legend:</strong> 🔗 = Link navigation, 🖱️ = Click navigation (JS)
    </div>
  </div>
  <div class="tree">
    ${renderNode(this.tree)}
  </div>
</body>
</html>`;

    const reportPath = path.join(this.options.outputDir, 'report.html');
    await fs.writeFile(reportPath, html);
    console.log(`📊 Report generated: ${reportPath}`);
    
    return reportPath;
  }
}

module.exports = NavTreeCrawler;
