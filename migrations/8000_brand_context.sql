-- Context settings: the free-text preferences and briefing that agents read with the brand.

ALTER TABLE brand_profiles ADD COLUMN preferences text, ADD COLUMN briefing text;
