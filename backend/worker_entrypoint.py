"""Custom RQ worker entrypoint.

Replaces `rq worker` CLI so we can configure Redis with socket keepalive,
preventing the "Redis connection timeout, quitting" crash every ~6 minutes
when the worker is idle.
"""
from __future__ import annotations

import logging
import os

from redis import Redis
from rq import Queue, Worker

logging.basicConfig(
    level=os.getenv("LOG_LEVEL", "INFO"),
    format="%(asctime)s %(levelname)s %(name)s %(message)s",
)

REDIS_URL = os.getenv("REDIS_URL", "redis://redis:6379/0")
QUEUE_NAME = os.getenv("INDEXING_QUEUE_NAME", "document-indexing")

redis_conn = Redis.from_url(
    REDIS_URL,
    socket_keepalive=True,
    socket_timeout=None,          # no read timeout — jobs can run for hours
    socket_connect_timeout=10,
    health_check_interval=30,     # ping Redis every 30s to keep connection alive
)

queues = [Queue(QUEUE_NAME, connection=redis_conn)]

worker = Worker(queues, connection=redis_conn)
worker.work(max_idle_time=3600, with_scheduler=True)
