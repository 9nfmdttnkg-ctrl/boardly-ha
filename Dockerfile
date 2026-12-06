FROM python:3.12-alpine

ENV PYTHONUNBUFFERED=1 \
    BOARDLY_HOST=0.0.0.0 \
    PORT=8099 \
    BOARDLY_DB=/data/boards.db

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app.py index.html app.js style.css ./

# /data is the add-on's persistent storage (included in HA backups)
CMD ["python", "app.py"]
