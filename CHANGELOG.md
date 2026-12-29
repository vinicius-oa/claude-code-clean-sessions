# Changelog

## 0.1.2

- Fixed: a session whose folder holds symbolic links could not be moved to the trash. Now it can, and it can be restored or deleted forever like any other.
- Links stay where they are while the session is in the trash, and are removed when you delete it forever. What a link points to is never read, moved or deleted, not even where the session's own folder is the link.

## 0.1.1

- Fixed: after sorting, changing page or moving sessions, the cursor and the highlighted row could be on different lines.
- "Delete forever?" now always starts on "No, keep them", so a second Enter cannot delete.
- New icon entry, screenshots, privacy policy and support sections.

## 0.1.0

- `/clean-sessions`: list, mark, move to trash, restore, delete forever.
