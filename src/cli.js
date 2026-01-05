#!/usr/bin/env node

const NavTreeCrawler = require('./crawler');
const path = require('path');
const fs = require('fs');

async function main() {
  const args = process.argv.slice(2);
  
  // Parse CLI arguments
  const options = {
    baseUrl: '',
    outputDir: null, // Will be auto-generated from URL if not specified
    maxDepth: 5,
    maxPages: 100,
  };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    
    if (arg === '--help' || arg === '-h') {
      console.log(`
NavTree Crawler v2.0 - Full-page screenshot tool for navigation trees

Usage:
  nav-tree-crawler <url> [options]

Basic Options:
  -o, --output <dir>       Output directory (default: ./screenshots_<hostname>)
  -d, --depth <n>          Max crawl depth (default: 5)
  -p, --pages <n>          Max pages to crawl (default: 100)
  --width <n>              Viewport width (default: 1920)
  --height <n>             Viewport height (default: 1080)
  --no-report              Skip HTML report generation
  --include-subdomains     Include subdomains in crawl

Authentication Options:
  --cookies <file>         Path to cookies JSON file
  --header <name:value>    Add HTTP header (can use multiple times)
  --local-storage <k=v>    Set localStorage item (can use multiple times)
  --session-storage <k=v>  Set sessionStorage item (can use multiple times)

Stealth Options:
  --no-stealth             Disable stealth mode
  --user-agent <ua>        Custom user agent string

Rate Limiting Options:
  --delay <ms>             Fixed delay between requests (default: 0)
  --random-delay <min-max> Random delay range, e.g., "500-2000"

Click Tracking Options:
  --no-click-tracking      Disable JS click tracking
  --click-timeout <ms>     Timeout for click navigation (default: 5000)

Examples:
  # Basic crawl
  nav-tree-crawler https://example.com

  # With rate limiting to be polite
  nav-tree-crawler https://example.com --random-delay 1000-3000

  # Authenticated crawl
  nav-tree-crawler https://dashboard.example.com --cookies ./cookies.json

  # With custom headers (e.g., API key)
  nav-tree-crawler https://api.example.com --header "Authorization:Bearer token123"

  # Full featured
  nav-tree-crawler https://spa.example.com \\
    --random-delay 500-1500 \\
    --cookies ./auth.json \\
    --depth 4 \\
    --pages 200

Cookies File Format:
  [
    {
      "name": "session",
      "value": "abc123",
      "domain": ".example.com",
      "path": "/"
    }
  ]
`);
      process.exit(0);
    }
    
    if (!arg.startsWith('-') && !options.baseUrl) {
      options.baseUrl = arg;
    } else if (arg === '-o' || arg === '--output') {
      options.outputDir = args[++i];
    } else if (arg === '-d' || arg === '--depth') {
      options.maxDepth = parseInt(args[++i], 10);
    } else if (arg === '-p' || arg === '--pages') {
      options.maxPages = parseInt(args[++i], 10);
    } else if (arg === '--width') {
      options.viewport = options.viewport || { width: 1920, height: 1080 };
      options.viewport.width = parseInt(args[++i], 10);
    } else if (arg === '--height') {
      options.viewport = options.viewport || { width: 1920, height: 1080 };
      options.viewport.height = parseInt(args[++i], 10);
    } else if (arg === '--no-report') {
      options.skipReport = true;
    } else if (arg === '--include-subdomains') {
      options.includeSubdomains = true;
    }
    // Authentication options
    else if (arg === '--cookies') {
      options.cookiesFile = args[++i];
    } else if (arg === '--header') {
      options.extraHeaders = options.extraHeaders || {};
      const [name, ...valueParts] = args[++i].split(':');
      options.extraHeaders[name] = valueParts.join(':');
    } else if (arg === '--local-storage') {
      options.localStorage = options.localStorage || {};
      const [key, ...valueParts] = args[++i].split('=');
      options.localStorage[key] = valueParts.join('=');
    } else if (arg === '--session-storage') {
      options.sessionStorage = options.sessionStorage || {};
      const [key, ...valueParts] = args[++i].split('=');
      options.sessionStorage[key] = valueParts.join('=');
    }
    // Stealth options
    else if (arg === '--no-stealth') {
      options.stealth = false;
    } else if (arg === '--user-agent') {
      options.userAgent = args[++i];
    }
    // Rate limiting options
    else if (arg === '--delay') {
      options.requestDelay = parseInt(args[++i], 10);
    } else if (arg === '--random-delay') {
      const [min, max] = args[++i].split('-').map(n => parseInt(n, 10));
      options.randomDelay = [min, max];
    }
    // Click tracking options
    else if (arg === '--no-click-tracking') {
      options.clickTracking = false;
    } else if (arg === '--click-timeout') {
      options.clickNavigationTimeout = parseInt(args[++i], 10);
    }
  }

  if (!options.baseUrl) {
    console.error('Error: Please provide a URL to crawl');
    console.error('Usage: nav-tree-crawler <url> [options]');
    console.error('Run with --help for more information');
    process.exit(1);
  }

  // Ensure URL has protocol
  if (!options.baseUrl.startsWith('http://') && !options.baseUrl.startsWith('https://')) {
    options.baseUrl = 'https://' + options.baseUrl;
  }

  // Auto-generate output directory from URL if not specified
  if (!options.outputDir) {
    options.outputDir = './' + NavTreeCrawler.urlToFolderName(options.baseUrl);
  }

  // Validate cookies file exists if specified
  if (options.cookiesFile && !fs.existsSync(options.cookiesFile)) {
    console.error(`Error: Cookies file not found: ${options.cookiesFile}`);
    process.exit(1);
  }

  try {
    const crawler = new NavTreeCrawler(options);
    await crawler.crawl();
    
    if (!options.skipReport) {
      await crawler.generateReport();
    }
    
    console.log('\n🎉 Done!');
  } catch (error) {
    console.error('❌ Error:', error.message);
    process.exit(1);
  }
}

main();
