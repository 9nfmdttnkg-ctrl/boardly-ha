# Boardly (beta)

A self-hosted, monday.com-style work board.

## Using it
After starting the add-on, click **Boardly** in the Home Assistant sidebar (or **Open Web UI** on the add-on page).

- Boards, colored groups, drag rows to reorder or move between groups
- Columns: Status, Priority, Text, Number, Date, Person, Checkbox
- Table and Kanban views
- Automations (e.g. when Status becomes Done, move the item to a group or archive it)

## Data and backups
All data is stored in `/data/boards.db` inside the add-on, which is included in normal Home Assistant backups.
Uninstalling the add-on deletes the data.

## Access
Boardly is only reachable through Home Assistant (ingress), so it uses your HA login. It has no accounts of its own.
