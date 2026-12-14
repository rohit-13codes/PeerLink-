FROM python:3.12-slim
WORKDIR /app

COPY services/ml-service/requirements.txt ./services/ml-service/requirements.txt
RUN pip install --no-cache-dir -r services/ml-service/requirements.txt

COPY services/ml-service/app ./services/ml-service/app
COPY data/sample ./data/sample
COPY models ./models

ENV PYTHONPATH=/app/services/ml-service
EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
