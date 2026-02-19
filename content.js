/**
 * Synergy Download Manager — Content Script
 *
 * Injected into all web pages at document_start.
 * Intercepts clicks on magnet: links and forwards them to the background
 * script instead of letting the browser handle them (which would normally
 * prompt to open an external application).
 */

let autoCaptureMagnets = true;

// Load the setting once on script initialisation.
browser.storage.sync.get({ autoCaptureMagnets: true }).then((result) => {
  autoCaptureMagnets = result.autoCaptureMagnets;
});

// React to storage changes so we pick up updates without a page reload.
browser.storage.onChanged.addListener((changes) => {
  if ('autoCaptureMagnets' in changes) {
    autoCaptureMagnets = changes.autoCaptureMagnets.newValue;
  }
});

// Use capture phase so we see the event before any page handler.
document.addEventListener(
  'click',
  (e) => {
    const link = e.target.closest('a[href^="magnet:"]');
    if (!link) return;
    if (!autoCaptureMagnets) return;

    e.preventDefault();
    e.stopPropagation();

    browser.runtime.sendMessage({
      action: 'magnetClicked',
      url: link.href,
    });
  },
  true
);
