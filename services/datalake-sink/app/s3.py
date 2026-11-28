"""Helpers síncronos de S3 (boto3). Llamar desde asyncio con asyncio.to_thread."""
import io
import json
from typing import Iterator

import boto3
import pandas as pd
from botocore.config import Config

from .config import settings

_client = None


def get_client():
    global _client
    if _client is None:
        _client = boto3.client(
            "s3",
            endpoint_url=settings.S3_ENDPOINT_URL,
            region_name=settings.AWS_DEFAULT_REGION,
            aws_access_key_id=settings.AWS_ACCESS_KEY_ID,
            aws_secret_access_key=settings.AWS_SECRET_ACCESS_KEY,
            config=Config(s3={"addressing_style": "path"}, retries={"max_attempts": 3}),
        )
    return _client


def put_json(bucket: str, key: str, obj) -> None:
    get_client().put_object(
        Bucket=bucket,
        Key=key,
        Body=json.dumps(obj, ensure_ascii=False).encode("utf-8"),
        ContentType="application/json",
    )


def get_json(bucket: str, key: str):
    return json.loads(get_client().get_object(Bucket=bucket, Key=key)["Body"].read())


def list_objects(bucket: str, prefix: str = "") -> Iterator[dict]:
    paginator = get_client().get_paginator("list_objects_v2")
    for page in paginator.paginate(Bucket=bucket, Prefix=prefix):
        yield from page.get("Contents", [])


def write_parquet(df: pd.DataFrame, bucket: str, key: str) -> None:
    buf = io.BytesIO()
    df.to_parquet(buf, index=False, engine="pyarrow")
    get_client().put_object(
        Bucket=bucket, Key=key, Body=buf.getvalue(), ContentType="application/vnd.apache.parquet"
    )


def read_parquet(bucket: str, key: str) -> pd.DataFrame:
    body = get_client().get_object(Bucket=bucket, Key=key)["Body"].read()
    return pd.read_parquet(io.BytesIO(body), engine="pyarrow")
