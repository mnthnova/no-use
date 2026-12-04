function protectImages(baseContent, currentContent) {
        const selector = 'p.plantuml, div.plantuml, img';
        const getTopLevelMedia = (root) => {
            const all = Array.from(root.querySelectorAll(selector));
            return all.filter(el => !all.some(parent => parent !== el && parent.contains(el)));
        };

        const baseMedia = getTopLevelMedia(baseContent);
        const currMedia = getTopLevelMedia(currentContent);
        const mediaMap = new Map();

        const getSignature = (el) => {
            const img = el.tagName === 'IMG' ? el : el.querySelector('img');
            const alt = img ? (img.getAttribute('alt') || '') : (el.textContent || '');

            if (alt.includes('@startuml')) {
                return 'UML:' + alt.replace(/\s+/g, ' ').trim();
            }

            const srcFile = img ? (img.getAttribute('src') || '').split('/').pop() : '';
            return 'IMG:' + srcFile;
        };

        const makeHash = (str) => {
            let h = 0;
            for (let i = 0; i < str.length; i++) {
                h = ((h << 5) - h) + str.charCodeAt(i);
                h |= 0;
            }
            return Math.abs(h).toString(36);
        };

        const baseSignatures = new Set(baseMedia.map(getSignature));
        const currSignatures = new Set(currMedia.map(getSignature));

        // Resolve target branch directory so deleted images load from target branch instead of 404ing
        const prevURL = getPreviousURL();
        const targetDir = prevURL ? prevURL.substring(0, prevURL.lastIndexOf('/') + 1) : '';

        baseMedia.forEach((el, idx) => {
            const sig = getSignature(el);
            const isChanged = !currSignatures.has(sig);
            const token = isChanged
                ? `VDMEDIAOLD${idx}END`
                : `VDMEDIASAME${makeHash(sig)}END`;

            if (isChanged && targetDir) {
                const imgs = el.tagName === 'IMG' ? [el] : Array.from(el.querySelectorAll('img'));
                imgs.forEach(img => {
                    const rawSrc = img.getAttribute('src');
                    if (rawSrc && !rawSrc.startsWith('http') && !rawSrc.startsWith('/')) {
                        img.setAttribute('src', new URL(rawSrc, window.location.origin + targetDir).pathname);
                    }
                });
            }

            mediaMap.set(token, { html: el.outerHTML, status: isChanged ? 'deleted' : 'same' });
            el.replaceWith(document.createTextNode(` ${token} `));
        });

        currMedia.forEach((el, idx) => {
            const sig = getSignature(el);
            const isChanged = !baseSignatures.has(sig);
            const token = isChanged
                ? `VDMEDIANEW${idx}END`
                : `VDMEDIASAME${makeHash(sig)}END`;

            mediaMap.set(token, { html: el.outerHTML, status: isChanged ? 'added' : 'same' });
            el.replaceWith(document.createTextNode(` ${token} `));
        });

        return mediaMap;
    }

    function restoreImages(htmlString, mediaMap) {
        return htmlString.replace(/VDMEDIA(?:OLD|NEW|SAME)[a-zA-Z0-9]+END/g, (match) => {
            const entry = mediaMap.get(match);
            if (!entry) return '';

            if (entry.status === 'same') {
                return entry.html;
            } else if (entry.status === 'deleted') {
                return `<del class="diff-img-deleted" style="display:block; width:fit-content; max-width:100%; border:3px solid #b31d28; background:#ffdce0; padding:8px; border-radius:6px; opacity:0.88; margin:10px 0;">${entry.html}</del>`;
            } else {
                return `<ins class="diff-img-added" style="display:block; width:fit-content; max-width:100%; border:3px solid #155724; background:#d4fcbc; padding:8px; border-radius:6px; margin:10px 0;">${entry.html}</ins>`;
            }
        });
    }
