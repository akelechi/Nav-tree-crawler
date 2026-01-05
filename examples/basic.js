/**
 * Basic example - crawl a website and generate screenshots
 */

const NavTreeCrawler = require('../src/crawler');

async function main() {
  // Basic usage - just provide a URL
  const crawler = new NavTreeCrawler({
    baseUrl: 'https://example.com',
    outputDir: './example-screenshots',
    maxDepth: 3,
    maxPages: 20,
  });

  const tree = await crawler.crawl();
  await crawler.generateReport();

  // The tree structure looks like:
  // {
  //   url: 'https://example.com',
  //   title: 'Example Domain',
  //   screenshot: 'd0_001_home_abc123.png',
  //   children: [
  //     {
  //       url: 'https://example.com/about',
  //       ctaText: 'About Us',
  //       screenshot: 'd1_002_about_def456.png',
  //       children: [...]
  //     }
  //   ]
  // }

  console.log('Tree structure:', JSON.stringify(tree, null, 2));
}

main().catch(console.error);
