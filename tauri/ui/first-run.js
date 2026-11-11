// A one-time welcome card for a brand-new tracker (audit F-12): what a cell is, how to log,
// where the data lives and how to back it up. It is shown only when no tracker existed on
// disk at startup, so an existing tracker never sees it, and once dismissed it is gone.
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.ChronoFirstRun = api;
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    // storedTrackerFound: Storage.load() returned a tracker at startup.
    function shouldShow({ storedTrackerFound, preferences }) {
        return !storedTrackerFound && preferences?.welcomeDismissed !== true;
    }

    const LINES = [
        ['Each row is a day', 'and each cell is half an hour of it.'],
        ['To log time,', 'drag across cells, then type an activity’s code or click the activity in the list.'],
        ['Your data stays on this PC', 'in the file below. Chronus keeps recovery points by itself.'],
        ['To back up,', 'use Settings → Data → Export.'],
    ];

    // Builds the card with DOM calls only, so the folder path is always plain text.
    function build(doc, { dataPath, onDismiss }) {
        const card = doc.createElement('section');
        card.id = 'first-run-card';
        card.className = 'first-run-card';
        card.setAttribute('role', 'dialog');
        card.setAttribute('aria-labelledby', 'first-run-title');
        const title = doc.createElement('h2');
        title.id = 'first-run-title';
        title.textContent = 'Welcome to Chronus';
        card.appendChild(title);
        const list = doc.createElement('ul');
        for (const [lead, rest] of LINES) {
            const item = doc.createElement('li');
            const strong = doc.createElement('strong');
            strong.textContent = lead;
            item.appendChild(strong);
            item.appendChild(doc.createTextNode(` ${rest}`));
            list.appendChild(item);
        }
        card.appendChild(list);
        if (dataPath) {
            const path = doc.createElement('code');
            path.className = 'first-run-path';
            path.textContent = dataPath;
            card.appendChild(path);
        }
        const button = doc.createElement('button');
        button.type = 'button';
        button.className = 'first-run-dismiss';
        button.textContent = 'Got it';
        button.addEventListener('click', () => {
            card.remove();
            onDismiss?.();
        });
        card.appendChild(button);
        return card;
    }

    function show(doc, options) {
        if (doc.getElementById('first-run-card')) return null;
        const card = build(doc, options);
        doc.body.appendChild(card);
        return card;
    }

    return { shouldShow, build, show, LINES };
});
