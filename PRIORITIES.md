# Priorities

Approach: get a simple version running smoothly first, then add features in **small batches**,
testing each before moving on.

## Version 1: done
- [x] Typed ideas: add, edit, move, delete
- [x] Labelled connections between any two ideas
- [x] Save and reopen maps (autosave; list of maps; rename; delete)
- [x] Infinite canvas: pan and zoom with mouse, touch and pinch
- [x] Undo / redo
- [x] Backup / import as a `.json` file
- [x] Works offline once loaded over https; installable on iPad

## Version 2: done
- [x] Arrows (one-way, two-way, none, reverse) and line styles/colours
- [x] Export: PNG image, PDF, Markdown outline

## Version 3: done
- [x] GitHub sync: maps as JSON files in a private repo, offline-first, version history, conflict copies
- [x] Automatic publishing to GitHub Pages

## Version 4: done
- [x] Search within a map and across all maps
- [x] Themes: paper notebook, clean, dark
- [x] Notebooks and tags
- [x] Links between maps
- [x] Idea colours, to-do checkboxes, longer notes, web links, images
- [x] Handwriting and sketches (Apple Pencil, drawing tablet, mouse in pen mode), eraser
- [x] Draw a line by hand between ideas to connect them
- [x] Draw / Idea pen modes: circle loose ink to make it an idea
- [x] View toggle: handwriting + text, handwriting only, text only
- [x] Exports include colours, to-dos, images, handwriting, notes and links

## Later (each needs a decision first)
- [ ] Handwriting → text (ink stays visible; text used for search/sharing): needs a recognition service or a large offline model
- [ ] Password / encryption lock on the device
- [ ] Read-only web link for sharing (maps are private by design)
- [ ] Native apps: Tauri (Windows, Linux, macOS) and Capacitor (Android, iOS)
