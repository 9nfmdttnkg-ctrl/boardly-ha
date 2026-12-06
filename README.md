# Boardly (Home Assistant add-on, beta)

Self-hosted monday.com-style boards. Flask + SQLite, no integrations.

## Install (Home Assistant OS / Supervised)
1. Copy this whole `boardly` folder into your HA `/addons` share (e.g. via the Samba or File editor / Studio Code Server add-on) so you end up with `/addons/boardly/config.yaml`.
2. Settings > Add-ons > Add-on Store > top-right menu (three dots) > **Check for updates** (or reload).
3. Scroll to **Local add-ons**, open **Boardly**, click **Install**, then **Start**.
4. Turn on **Show in sidebar**. Open **Boardly** from the sidebar.

Updating after changes: edit the files, bump `version` in config.yaml, then Check for updates > Boardly > Rebuild/Update.

Data lives in the add-on's /data (`boards.db`) and is part of HA backups. Uninstalling removes it.

## Run without HA (for testing)
    pip install -r requirements.txt && python app.py   # http://127.0.0.1:5000
