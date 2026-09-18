FROM python:3.11-slim
WORKDIR /app
COPY control-plane/api/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY control-plane/api/app ./app
COPY control-plane/web /web
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8080"]
