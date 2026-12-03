
function showToast(message, type = 'info', duration = 2800) {
        // Inject toast styles once
        if (!document.getElementById('vd-toast-styles')) {
            const style = document.createElement('style');
            style.id = 'vd-toast-styles';
            style.textContent = `
                #vd-toast-container {
                    position: fixed;
                    top: 20px;
                    right: 24px;
                    z-index: 1000000;
                    display: flex;
                    flex-direction: column;
                    gap: 10px;
                    pointer-events: none;
                    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
                }
                .vd-toast {
                    pointer-events: auto;
                    display: flex;
                    align-items: center;
                    gap: 12px;
                    min-width: 240px;
                    max-width: 360px;
                    padding: 12px 16px;
                    border-radius: 10px;
                    background: #24292e;
                    color: #ffffff;
                    font-size: 13.5px;
                    font-weight: 600;
                    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.28);
                    border: 1px solid rgba(255, 255, 255, 0.12);
                    transform: translateX(120%);
                    opacity: 0;
                    transition: transform 0.35s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.3s ease;
                }
                .vd-toast.vd-show {
                    transform: translateX(0);
                    opacity: 1;
                }
                .vd-toast.vd-hide {
                    transform: translateX(120%);
                    opacity: 0;
                }
                .vd-toast-ring {
                    width: 24px;
                    height: 24px;
                    flex-shrink: 0;
                    transform: rotate(-90deg);
                }
                .vd-toast-ring-bg {
                    fill: none;
                    stroke: rgba(255, 255, 255, 0.18);
                    stroke-width: 3;
                }
                .vd-toast-ring-fill {
                    fill: none;
                    stroke-width: 3;
                    stroke-linecap: round;
                    stroke-dasharray: 62.83;
                    stroke-dashoffset: 62.83;
                }
                @keyframes vdFillRing {
                    from { stroke-dashoffset: 62.83; }
                    to   { stroke-dashoffset: 0; }
                }
            `;
            document.head.appendChild(style);
        }

        let container = document.getElementById('vd-toast-container');
        if (!container) {
            container = document.createElement('div');
            container.id = 'vd-toast-container';
            document.body.appendChild(container);
        }

        // Remove any older toast immediately so they don't stack awkwardly
        container.innerHTML = '';

        const accentColors = {
            success: '#2ea44f',
            warning: '#f1c40f',
            error: '#e74c3c',
            info: '#388bfd'
        };
        const ringColor = accentColors[type] || accentColors.info;

        const toast = document.createElement('div');
        toast.className = 'vd-toast';
        toast.innerHTML = `
            <svg class="vd-toast-ring" viewBox="0 0 24 24">
                <circle class="vd-toast-ring-bg" cx="12" cy="12" r="10"></circle>
                <circle class="vd-toast-ring-fill" cx="12" cy="12" r="10"
                    style="stroke: ${ringColor}; animation: vdFillRing ${duration}ms linear forwards;">
                </circle>
            </svg>
            <span style="line-height: 1.35;">${message}</span>
        `;

        container.appendChild(toast);

        // Trigger slide-in on next animation frame
        requestAnimationFrame(() => {
            requestAnimationFrame(() => toast.classList.add('vd-show'));
        });

        // Slide out cleanly when the circular ring finishes filling
        setTimeout(() => {
            toast.classList.remove('vd-show');
            toast.classList.add('vd-hide');
            setTimeout(() => toast.remove(), 380);
        }, duration);
    }

    async function toggleDiff() {
        if (diffActive) {
            clearHighlights();
            diffActive = false;
            if (window.destroyDiffNavigator) window.destroyDiffNavigator();
            showToast('Visual Diff: OFF', 'info', 2000);
        } else {
            if (!previousHTML) {
                showToast('Loading Previous Version...', 'info', 1800);
                previousHTML = await fetchPreviouspage();
            }

            if (previousHTML) {
                let count = applyDiff(previousHTML, document);

                if (count === 0) {
                    // Files have zero differences: keep diff OFF
                    diffActive = false;
                    if (window.destroyDiffNavigator) window.destroyDiffNavigator();
                    showToast(`No differences found vs "${targetBranch}"`, 'warning', 2800);
                } else {
                    diffActive = true;
                    showToast(`Visual Diff: ON (${count} changes)`, 'success', 2500);
                    if (window.initDiffNavigator) window.initDiffNavigator();
                }
            } else {
                showToast('Page not found in target version', 'error', 2800);
            }
        }
    }

    console.log('Visual Diff Ready (Sidebar Controls + Navigator Linked)');
})();








(function () {
    'use strict';

    let diffChunks = [];
    let currentIdx = -1;

    function injectNavigatorStyles() {
        if (document.getElementById('diff-navigator-styles')) return;

        const style = document.createElement('style');
        style.id = 'diff-navigator-styles';
        style.textContent = `
            /* Floating Top-Center Pill (Completely clear of bottom-right Lang/PDF menu) */
            #diff-nav-pill {
                position: fixed;
                top: 18px;
                left: 50%;
                transform: translateX(-50%) translateY(-20px);
                opacity: 0;
                background: #24292e;
                color: #ffffff;
                padding: 7px 12px;
                border-radius: 999px;
                box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28);
                border: 1px solid #444d56;
                display: flex;
                align-items: center;
                gap: 8px;
                font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
                font-size: 13px;
                font-weight: 600;
                z-index: 999998;
                transition: transform 0.25s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.2s ease;
            }
            #diff-nav-pill.visible {
                transform: translateX(-50%) translateY(0);
                opacity: 1;
            }
            .diff-nav-btn {
                background: #2f363d;
                color: #ffffff;
                border: 1px solid #444d56;
                border-radius: 999px;
                padding: 4px 12px;
                font-size: 12px;
                font-weight: 600;
                cursor: pointer;
                display: flex;
                align-items: center;
                gap: 4px;
                transition: background 0.15s, border-color 0.15s;
            }
            .diff-nav-btn:hover {
                background: #0366d6;
                border-color: #0366d6;
            }
            #diff-nav-status {
                padding: 0 8px;
                min-width: 64px;
                text-align: center;
                color: #e1e4e8;
                font-variant-numeric: tabular-nums;
            }

            /* Visual Pointer: Highlights exact block where user currently stands */
            .diff-pointer-active {
                position: relative;
                outline: 2px solid #0366d6 !important;
                outline-offset: 4px;
                border-radius: 4px;
                box-shadow: 0 0 0 5px rgba(3, 102, 214, 0.16) !important;
                transition: outline 0.2s ease, box-shadow 0.2s ease;
            }
            .diff-pointer-badge {
                position: absolute;
                top: -22px;
                left: -2px;
                background: #0366d6;
                color: #ffffff;
                font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
                font-size: 10px;
                font-weight: 700;
                letter-spacing: 0.4px;
                padding: 2px 7px;
                border-radius: 4px;
                box-shadow: 0 2px 6px rgba(0, 0, 0, 0.2);
                pointer-events: none;
                z-index: 10;
                text-transform: uppercase;
            }
        `;
        document.head.appendChild(style);
    }

    function getContentContainer() {
        return document.querySelector('[itemprop="articleBody"]') ||
               document.querySelector('.document') ||
               document.querySelector('[role="main"]') ||
               document.body;
    }

    function removePointerVisuals() {
        document.querySelectorAll('.diff-pointer-active').forEach(el => {
            el.classList.remove('diff-pointer-active');
        });
        document.querySelectorAll('.diff-pointer-badge').forEach(badge => badge.remove());
    }

    function goToChunk(index) {
        if (diffChunks.length === 0) return;

        removePointerVisuals();

        // Wrap-around navigation
        currentIdx = (index + diffChunks.length) % diffChunks.length;
        const target = diffChunks[currentIdx];

        // Auto-open if inside a collapsed <details> block
        const detailsParent = target.closest('details');
        if (detailsParent && !detailsParent.open) {
            detailsParent.open = true;
        }

        // Apply visual pointer highlight + floating "CURRENT" indicator tag
        target.classList.add('diff-pointer-active');

        // Add visual badge if the element can safely hold a positioned child (not <tr>)
        if (target.tagName !== 'TR') {
            const badge = document.createElement('span');
            badge.className = 'diff-pointer-badge';
            badge.textContent = `Change ${currentIdx + 1}/${diffChunks.length}`;
            target.appendChild(badge);
        }

        target.scrollIntoView({ behavior: 'smooth', block: 'center' });

        const counter = document.getElementById('diff-nav-status');
        if (counter) {
            counter.textContent = `${currentIdx + 1} / ${diffChunks.length}`;
        }
    }

    function initDiffNavigator() {
        destroyDiffNavigator();

        const container = getContentContainer();
        if (!container) return;

        // Collect all rendered <ins> and <del> elements
        const rawDiffs = Array.from(container.querySelectorAll('ins, del'));
        if (rawDiffs.length === 0) return;

        // Group adjacent word-level tags inside the same sentence/row into 1 logical stop
        const seenBlocks = new Set();
        diffChunks = [];

        rawDiffs.forEach(node => {
            const block = node.closest('tr, p, li, h1, h2, h3, h4, pre, dd, blockquote') || node;
            if (!seenBlocks.has(block)) {
                seenBlocks.add(block);
                diffChunks.push(block);
            }
        });

        injectNavigatorStyles();

        const pill = document.createElement('div');
        pill.id = 'diff-nav-pill';
        pill.innerHTML = `
            <button id="diff-nav-prev" class="diff-nav-btn" title="Previous Change (k / ↑)">▲ Prev</button>
            <span id="diff-nav-status">1 / ${diffChunks.length}</span>
            <button id="diff-nav-next" class="diff-nav-btn" title="Next Change (j / ↓)">Next ▼</button>
        `;
        document.body.appendChild(pill);

        document.getElementById('diff-nav-prev').addEventListener('click', () => goToChunk(currentIdx - 1));
        document.getElementById('diff-nav-next').addEventListener('click', () => goToChunk(currentIdx + 1));

        requestAnimationFrame(() => pill.classList.add('visible'));

        // Automatically focus & scroll to the first change
        goToChunk(0);
    }

    function destroyDiffNavigator() {
        removePointerVisuals();
        diffChunks = [];
        currentIdx = -1;
        const pill = document.getElementById('diff-nav-pill');
        if (pill) pill.remove();
    }

    // Optional keyboard navigation ONLY while the navigator bar is active
    document.addEventListener('keydown', function (e) {
        if (diffChunks.length === 0) return;
        if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName) || e.target.isContentEditable) return;

        if (e.key === 'j' || e.key === 'ArrowDown') {
            e.preventDefault();
            goToChunk(currentIdx + 1);
        } else if (e.key === 'k' || e.key === 'ArrowUp') {
            e.preventDefault();
            goToChunk(currentIdx - 1);
        }
    });

    // Expose cleanly to visual-diff.js
    window.initDiffNavigator = initDiffNavigator;
    window.destroyDiffNavigator = destroyDiffNavigator;
})();
