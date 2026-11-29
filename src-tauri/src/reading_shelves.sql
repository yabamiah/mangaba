-- Keep the oldest local category ID, including its appearance and existing links.
INSERT OR IGNORE INTO manga_categories(manga_id, category_id)
SELECT links.manga_id, canonical.id FROM manga_categories links
JOIN reading_categories original ON original.id = links.category_id
JOIN reading_categories canonical ON canonical.status = original.status AND canonical.rank = 1
WHERE original.rank > 1;
DELETE FROM categories WHERE id IN (SELECT id FROM reading_categories WHERE rank > 1);
UPDATE categories SET name = (SELECT status FROM reading_categories WHERE id = categories.id)
WHERE id IN (SELECT id FROM reading_categories WHERE name <> status);
-- An existing local status takes precedence over a later imported association.
DELETE FROM manga_categories WHERE rowid IN (
    SELECT link FROM (
        SELECT mc.rowid AS link, row_number() OVER (PARTITION BY mc.manga_id ORDER BY mc.rowid) AS position
        FROM manga_categories mc JOIN reading_categories rc ON mc.category_id = rc.id
    ) WHERE position > 1
);
