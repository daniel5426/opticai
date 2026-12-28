from uuid import uuid4
import base64
import logging
import re
from urllib.parse import unquote
from supabase import create_client
import config

logger = logging.getLogger(__name__)

def get_supabase_client():
    supabase_url = getattr(config.settings, 'SUPABASE_URL', None)
    # The bucket is private with no access policies, so the public key is refused where SUPABASE_KEY holds one.
    supabase_key = getattr(config.settings, 'SUPABASE_SERVICE_ROLE_KEY', None) or getattr(config.settings, 'SUPABASE_KEY', None)
    if not supabase_url or not supabase_key:
        raise Exception("Supabase configuration missing")
    return create_client(supabase_url, supabase_key)

YEAR = 365 * 24 * 60 * 60
_STORED_OBJECT = re.compile(r"/storage/v1/object/(?:sign|public)/([^/]+)/([^?'\"\s]+)")


def _signed_url(sb, bucket: str, key: str, expires_in: int) -> str:
    signed = sb.storage.from_(bucket).create_signed_url(key, expires_in)
    data = signed.get('data') or signed
    # The storage client answers with `signedURL`.
    url = data.get('signedURL') or data.get('signedUrl') or data.get('signed_url')
    if not url:
        raise RuntimeError("Storage returned no address for the image")
    return url


def fresh_image_url(stored: str | None, folders: tuple[str, ...], expires_in: int = 60 * 60) -> str | None:
    """A working address for an uploaded image. Stored addresses can expire, and some were stored malformed.

    Users can write the stored value, so only an image directly inside one of `folders` is given a new address.
    """
    match = _STORED_OBJECT.search(stored or "")
    if not match:
        return stored or None
    bucket, key = match.group(1), unquote(match.group(2))
    if bucket != (config.settings.SUPABASE_BUCKET or "opticai") or key.rpartition("/")[0] not in folders:
        return stored
    try:
        return _signed_url(get_supabase_client(), bucket, key, expires_in)
    except Exception:
        logger.exception("Could not renew an image address")
        return stored


def upload_base64_image(base64_input: str, path_prefix: str, expires_in: int = YEAR) -> str:
    if not base64_input:
        return base64_input
    if isinstance(base64_input, str) and base64_input.lower().startswith(('http://', 'https://')):
        return base64_input
    if isinstance(base64_input, str) and (
        base64_input.startswith('/storage/') or
        base64_input.startswith('storage/') or
        '/storage/v1/object/' in base64_input
    ):
        return base64_input
    # Heuristic: if it looks like a path (contains '/') and a common image extension, treat as existing path
    if isinstance(base64_input, str) and '/' in base64_input and any(base64_input.lower().endswith(ext) for ext in ('.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg')):
        return base64_input
    mime = 'image/png'
    data_str = base64_input
    m = re.match(r"^data:([^;]+);base64,(.*)$", base64_input)
    if m:
        mime = m.group(1) or mime
        data_str = m.group(2) or ''
    try:
        file_bytes = base64.b64decode(data_str)
    except Exception:
        file_bytes = base64.b64decode(base64_input)
    ext = 'png'
    if '/' in mime:
        ext = mime.split('/')[-1] or 'png'
    unique_name = f"{uuid4().hex}.{ext}"
    storage_path = f"{path_prefix}/{unique_name}"
    bucket = getattr(config.settings, 'SUPABASE_BUCKET', None) or 'opticai'
    sb = get_supabase_client()
    sb.storage.from_(bucket).upload(file=file_bytes, path=storage_path, file_options={"content-type": mime})
    return _signed_url(sb, bucket, storage_path, expires_in)
