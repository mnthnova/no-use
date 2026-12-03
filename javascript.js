
function protectImages(baseContent, currentContent) {
        const baseImgs = Array.from(baseContent.querySelectorAll('img'));
        const currImgs = Array.from(currentContent.querySelectorAll('img'));
        const imageMap = new Map();

        const getImgSignature = (img) => {
            const alt = (img.getAttribute('alt') || '').trim();
            if (alt.includes('@startuml')) {
                return 'UML:' + alt.replace(/\s+/g, ' ');
            }
            const srcFile = (img.getAttribute('src') || '').split('/').pop();
            return 'IMG:' + srcFile;
        };

        const baseSignatures = new Set(baseImgs.map(getImgSignature));
        const currSignatures = new Set(currImgs.map(getImgSignature));

        baseImgs.forEach((img, idx) => {
            const sig = getImgSignature(img);
            const isChanged = !currSignatures.has(sig);
            const token = isChanged
                ? `__DIFFIMG_OLD_${idx}__`
                : `__DIFFIMG_SAME_${btoa(unescape(encodeURIComponent(sig))).replace(/[^a-zA-Z0-9]/g, '').slice(0, 16)}__`;
            imageMap.set(token, { html: img.outerHTML, status: isChanged ? 'deleted' : 'same' });
            img.replaceWith(document.createTextNode(token));
        });

        currImgs.forEach((img, idx) => {
            const sig = getImgSignature(img);
            const isChanged = !baseSignatures.has(sig);
            const token = isChanged
                ? `__DIFFIMG_NEW_${idx}__`
                : `__DIFFIMG_SAME_${btoa(unescape(encodeURIComponent(sig))).replace(/[^a-zA-Z0-9]/g, '').slice(0, 16)}__`;
            imageMap.set(token, { html: img.outerHTML, status: isChanged ? 'added' : 'same' });
            img.replaceWith(document.createTextNode(token));
        });

        return imageMap;
    }

    function restoreImages(htmlString, imageMap) {
        return htmlString.replace(/__DIFFIMG_(?:OLD|NEW|SAME)_[a-zA-Z0-9]+__/g, (match) => {
            const entry = imageMap.get(match);
            if (!entry) return '';

            if (entry.status === 'same') {
                return entry.html;
            } else if (entry.status === 'deleted') {
                return `<del class="diff-img-deleted" style="display:inline-block; border:3px solid #b31d28; background:#ffdce0; padding:6px; border-radius:6px; opacity:0.85;">${entry.html}</del>`;
            } else {
                return `<ins class="diff-img-added" style="display:inline-block; border:3px solid #155724; background:#d4fcbc; padding:6px; border-radius:6px;">${entry.html}</ins>`;
            }
        });
    }
