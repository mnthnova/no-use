            # 5b. Translate Block Headers (alt, else, opt, loop, group, title, etc.)
            block_match = re.match(r'^([ \t]*(?:alt|else|opt|loop|group|par|break|critical|title|header|footer)[ \t]+)(.+)$', line, flags=re.IGNORECASE)
            if block_match:
                keyword_part = block_match.group(1)   # e.g., '   alt '
                condition_text = block_match.group(2) # e.g., 'valid credentials'
                translated_lines.append(f'{keyword_part}{call_api(condition_text)}')
                continue
