#!/bin/bash
# One worker on purpose: the login limiter lives in process memory (same as the Dockerfile)
gunicorn -w 1 -k uvicorn.workers.UvicornWorker main:app
