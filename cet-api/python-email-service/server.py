import base64
import binascii
import hmac
import json
import os
import re
import smtplib
import socket
import ssl
import urllib.error
import urllib.request
from email.message import EmailMessage
from email.utils import formataddr, make_msgid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse


EMAIL_PATTERN = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")
MAX_REQUEST_BYTES = 15 * 1024 * 1024
MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024
MAX_INLINE_GIF_BYTES = 1024 * 1024
CONTENT_ID_PATTERN = re.compile(r"^[A-Za-z0-9._-]{1,100}$")
PDF_FILENAME_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,119}\.pdf$", re.IGNORECASE)


class EmailDeliveryError(Exception):
    def __init__(self, message, *, category="smtp_error", retryable=False, uncertain=False, status_code=502, cause=None):
        super().__init__(message)
        self.category = category
        self.retryable = retryable
        self.uncertain = uncertain
        self.status_code = status_code
        self.cause_type = type(cause).__name__ if cause else None
        self.cause_errno = getattr(cause, "errno", None)
        self.cause_winerror = getattr(cause, "winerror", None)


def load_local_environment():
    env_path = Path(__file__).resolve().parents[1] / ".env"
    if not env_path.is_file():
        return
    for line in env_path.read_text(encoding="utf-8").splitlines():
        key, separator, value = line.partition("=")
        if separator and key.strip() and not key.lstrip().startswith("#"):
            os.environ.setdefault(key.strip(), value.strip().strip("\"'"))


def mailer_configuration(environ=None):
    values = os.environ if environ is None else environ
    try:
        port = int(values.get("SMTP_PORT", values.get("EMAIL_SMTP_PORT", "587")))
    except ValueError:
        port = 0
    username = values.get("SMTP_USERNAME", values.get("EMAIL_SMTP_USERNAME", "")).strip()
    return {
        "host": values.get("SMTP_HOST", values.get("EMAIL_SMTP_HOST", "")).strip(),
        "port": port,
        "username": username,
        "password": values.get("SMTP_PASSWORD", values.get("EMAIL_SMTP_PASSWORD", "")),
        "sender": values.get("EMAIL_FROM", values.get("EMAIL_SMTP_FROM", "")).strip() or username,
        "sender_name": values.get("EMAIL_FROM_NAME", values.get("EMAIL_SENDER_NAME", "CETNova")).strip() or "CETNova",
        "service_token": values.get("PYTHON_EMAIL_SERVICE_TOKEN", ""),
        "brevo_api_key": values.get("BREVO_API_KEY", "").strip(),
        "asset_base_url": values.get("EMAIL_ASSET_BASE_URL", "").strip().rstrip("/"),
    }


def is_configured(environ=None):
    config = mailer_configuration(environ)
    if config["brevo_api_key"]:
        asset_url = urlparse(config["asset_base_url"])
        return bool(
            EMAIL_PATTERN.fullmatch(config["sender"])
            and config["service_token"]
            and asset_url.scheme == "https"
            and asset_url.netloc
        )
    return bool(
        config["host"]
        and 1 <= config["port"] <= 65535
        and EMAIL_PATTERN.fullmatch(config["username"])
        and config["password"]
        and EMAIL_PATTERN.fullmatch(config["sender"])
        and config["service_token"]
    )


def configuration_diagnostics(environ=None):
    config = mailer_configuration(environ)
    missing = []
    if config["brevo_api_key"]:
        if not EMAIL_PATTERN.fullmatch(config["sender"]):
            missing.append("EMAIL_FROM")
        if not config["service_token"]:
            missing.append("PYTHON_EMAIL_SERVICE_TOKEN")
        asset_url = urlparse(config["asset_base_url"])
        if asset_url.scheme != "https" or not asset_url.netloc:
            missing.append("EMAIL_ASSET_BASE_URL")
        return {"configured": not missing, "missing": missing}
    if not config["host"]:
        missing.append("SMTP_HOST")
    if not 1 <= config["port"] <= 65535:
        missing.append("SMTP_PORT")
    if not EMAIL_PATTERN.fullmatch(config["username"]):
        missing.append("SMTP_USERNAME")
    if not config["password"]:
        missing.append("SMTP_PASSWORD")
    if not EMAIL_PATTERN.fullmatch(config["sender"]):
        missing.append("EMAIL_FROM")
    if not config["service_token"]:
        missing.append("PYTHON_EMAIL_SERVICE_TOKEN")
    return {"configured": not missing, "missing": missing}


def decode_attachment(attachment):
    if not isinstance(attachment, dict) or not isinstance(attachment.get("data"), str):
        raise EmailDeliveryError("The email attachment is invalid.", category="request_validation", status_code=400)

    content_type = attachment.get("contentType")
    if content_type == "image/gif":
        max_bytes = MAX_INLINE_GIF_BYTES
        filename = "welcome-animation.gif"
    elif content_type == "application/pdf":
        max_bytes = MAX_ATTACHMENT_BYTES
        filename = attachment.get("filename")
        if not isinstance(filename, str) or not PDF_FILENAME_PATTERN.fullmatch(filename):
            raise EmailDeliveryError("The PDF attachment filename is invalid.", category="request_validation", status_code=400)
    else:
        raise EmailDeliveryError("The email attachment type is not supported.", category="request_validation", status_code=400)

    encoded_data = attachment["data"]
    if len(encoded_data) > 4 * ((max_bytes + 2) // 3):
        raise EmailDeliveryError("The email attachment is too large.", category="request_validation", status_code=413)
    try:
        attachment_data = base64.b64decode(encoded_data, validate=True)
    except (binascii.Error, ValueError):
        raise EmailDeliveryError("The email attachment is invalid.", category="request_validation", status_code=400)
    if len(attachment_data) > max_bytes:
        raise EmailDeliveryError("The email attachment is too large.", category="request_validation", status_code=413)

    if content_type == "image/gif":
        content_id = attachment.get("contentId")
        if (
            not isinstance(content_id, str)
            or not CONTENT_ID_PATTERN.fullmatch(content_id)
            or not attachment_data.startswith((b"GIF87a", b"GIF89a"))
        ):
            raise EmailDeliveryError("The inline GIF attachment is invalid.", category="request_validation", status_code=400)
    elif not attachment_data.startswith(b"%PDF-"):
        raise EmailDeliveryError("The PDF attachment is invalid.", category="request_validation", status_code=400)

    return {
        "content_type": content_type,
        "content_id": attachment.get("contentId"),
        "data": attachment_data,
        "filename": filename,
    }


def send_with_brevo_api(payload, config, attachments):
    api_payload = {
        "sender": {"email": config["sender"], "name": config["sender_name"]},
        "to": [
            {"email": recipient["email"], **({"name": recipient["name"]} if recipient.get("name") else {})}
            for recipient in payload["to"]
        ],
        "subject": payload["subject"].strip(),
        "htmlContent": payload["htmlContent"],
        "textContent": payload["textContent"],
    }
    pdf_attachments = []
    for attachment in attachments:
        if attachment["content_type"] == "image/gif":
            image_url = f'{config["asset_base_url"]}/welcome-animation.gif'
            api_payload["htmlContent"] = api_payload["htmlContent"].replace(
                f'cid:{attachment["content_id"]}',
                image_url,
            )
        else:
            pdf_attachments.append({
                "name": attachment["filename"],
                "content": base64.b64encode(attachment["data"]).decode("ascii"),
            })
    if pdf_attachments:
        api_payload["attachment"] = pdf_attachments

    request = urllib.request.Request(
        "https://api.brevo.com/v3/smtp/email",
        data=json.dumps(api_payload).encode("utf-8"),
        headers={
            "accept": "application/json",
            "api-key": config["brevo_api_key"],
            "content-type": "application/json",
        },
        method="POST",
    )
    print("[python-mailer] " + json.dumps({"event": "brevo_api_request"}))
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            response_body = response.read()
    except urllib.error.HTTPError as error:
        retryable = error.code == 429 or error.code >= 500
        raise EmailDeliveryError(
            "Brevo's email API rejected the request.",
            category="brevo_api_rejected",
            retryable=retryable,
            status_code=503 if retryable else 502,
            cause=error,
        ) from error
    except (urllib.error.URLError, TimeoutError, socket.timeout, OSError) as error:
        raise EmailDeliveryError(
            "Could not confirm the Brevo API response; delivery status is unknown.",
            category="brevo_api_delivery_unknown",
            uncertain=True,
            status_code=502,
            cause=error,
        ) from error

    try:
        result = json.loads(response_body)
    except (json.JSONDecodeError, UnicodeDecodeError) as error:
        raise EmailDeliveryError(
            "Could not confirm the Brevo API response; delivery status is unknown.",
            category="brevo_api_delivery_unknown",
            uncertain=True,
            status_code=502,
            cause=error,
        ) from error
    message_id = result.get("messageId") if isinstance(result, dict) else None
    if not isinstance(message_id, str) or not message_id:
        raise EmailDeliveryError(
            "Could not confirm the Brevo API response; delivery status is unknown.",
            category="brevo_api_delivery_unknown",
            uncertain=True,
            status_code=502,
        )
    print("[python-mailer] " + json.dumps({"event": "provider_accepted", "provider": "brevo_api", "messageId": message_id}))
    return {"messageId": message_id}


def local_service_port(environ=None):
    values = os.environ if environ is None else environ
    host = values.get("EMAIL_SERVICE_HOST", "127.0.0.1")
    service_port = values.get("EMAIL_SERVICE_PORT")
    render_port = values.get("PORT") if host == "0.0.0.0" else None
    return int(service_port or render_port or "8000")


def send_email(payload, environ=None):
    config = mailer_configuration(environ)
    if not is_configured(environ):
        raise EmailDeliveryError(
            "Python mailer provider configuration is incomplete.",
            category="mailer_configuration",
            status_code=503,
        )
    if not isinstance(payload, dict):
        raise EmailDeliveryError("Email payload must be an object.", category="request_validation", status_code=400)

    recipients = payload.get("to")
    if (
        not isinstance(recipients, list)
        or not recipients
        or any(
            not isinstance(recipient, dict)
            or not isinstance(recipient.get("email"), str)
            or not EMAIL_PATTERN.fullmatch(recipient["email"])
            for recipient in recipients
        )
    ):
        raise EmailDeliveryError("The notification recipient address is invalid.", category="request_validation", status_code=400)

    subject = payload.get("subject")
    html_content = payload.get("htmlContent")
    text_content = payload.get("textContent")
    attachments = payload.get("attachments", [])
    if (
        not isinstance(subject, str)
        or not subject.strip()
        or "\r" in subject
        or "\n" in subject
        or not isinstance(html_content, str)
        or not isinstance(text_content, str)
    ):
        raise EmailDeliveryError("Email subject and message content are required.", category="request_validation", status_code=400)
    if not isinstance(attachments, list):
        raise EmailDeliveryError("Email attachments must be an array.", category="request_validation", status_code=400)
    validated_attachments = [decode_attachment(attachment) for attachment in attachments]
    if config["brevo_api_key"]:
        return send_with_brevo_api(payload, config, validated_attachments)

    message = EmailMessage()
    message["Subject"] = subject.strip()
    sender_name = config["sender_name"].replace("\r", " ").replace("\n", " ")
    message["From"] = formataddr((sender_name, config["sender"]))
    message["To"] = ", ".join(
        formataddr(
            (
                str(recipient.get("name") or "").replace("\r", " ").replace("\n", " "),
                recipient["email"],
            )
        )
        for recipient in recipients
    )
    message["Message-ID"] = make_msgid()
    message.set_content(text_content)
    message.add_alternative(html_content, subtype="html")
    for attachment in validated_attachments:
        if attachment["content_type"] == "image/gif":
            html_part = message.get_payload()[1]
            html_part.add_related(
                attachment["data"],
                maintype="image",
                subtype="gif",
                cid=attachment["content_id"],
                filename=attachment["filename"],
            )
        else:
            message.add_attachment(
                attachment["data"],
                maintype="application",
                subtype="pdf",
                filename=attachment["filename"],
            )

    send_started = False
    try:
        context = ssl.create_default_context()
        print("[python-mailer] " + json.dumps({
            "event": "smtp_connect",
            "host": config["host"],
            "port": config["port"],
            "tls_mode": "implicit_tls" if config["port"] == 465 else "starttls",
        }))
        if config["port"] == 465:
            with smtplib.SMTP_SSL(config["host"], config["port"], timeout=20, context=context) as smtp:
                smtp.login(config["username"], config["password"])
                send_started = True
                smtp.send_message(message)
        else:
            with smtplib.SMTP(config["host"], config["port"], timeout=20) as smtp:
                smtp.ehlo()
                smtp.starttls(context=context)
                smtp.ehlo()
                smtp.login(config["username"], config["password"])
                send_started = True
                smtp.send_message(message)
    except smtplib.SMTPAuthenticationError as error:
        raise EmailDeliveryError(
            "SMTP authentication failed. For Brevo, use the SMTP login and a generated SMTP key, not the account password or API key.",
            category="smtp_authentication",
            status_code=502,
        ) from error
    except smtplib.SMTPRecipientsRefused as error:
        retryable = any(
            400 <= int(response[0]) < 500
            for response in error.recipients.values()
            if isinstance(response, tuple) and response
        )
        raise EmailDeliveryError(
            "The SMTP server rejected the recipient.",
            category="smtp_recipient_rejected",
            retryable=retryable,
            status_code=503 if retryable else 502,
        ) from error
    except smtplib.SMTPResponseException as error:
        retryable = 400 <= error.smtp_code < 500
        raise EmailDeliveryError(
            "The SMTP server rejected the email.",
            category="smtp_response",
            retryable=retryable,
            status_code=503 if retryable else 502,
        ) from error
    except ssl.SSLError as error:
        raise EmailDeliveryError(
            "TLS negotiation with the SMTP server failed. Check the provider's port and TLS settings.",
            category="smtp_tls",
            retryable=False,
            status_code=502,
        ) from error
    except smtplib.SMTPNotSupportedError as error:
        raise EmailDeliveryError(
            "The SMTP server does not support the configured TLS mode. Check the provider's port and TLS settings.",
            category="smtp_tls",
            retryable=False,
            status_code=502,
        ) from error
    except socket.gaierror as error:
        raise EmailDeliveryError(
            "DNS lookup for the SMTP server failed. Check EMAIL_SMTP_HOST and the mailer network.",
            category="smtp_dns",
            retryable=True,
            status_code=503,
        ) from error
    except (TimeoutError, socket.timeout, ConnectionRefusedError, OSError, smtplib.SMTPServerDisconnected) as error:
        if not send_started:
            if isinstance(error, (TimeoutError, socket.timeout)):
                message = "Timed out connecting to the SMTP server before sending; no email was submitted."
                category = "smtp_timeout"
            elif isinstance(error, ConnectionRefusedError):
                message = "The SMTP server refused the connection before sending; no email was submitted."
                category = "smtp_connection_refused"
            else:
                message = "Could not connect to the SMTP server before sending; no email was submitted."
                category = "smtp_connection"
            raise EmailDeliveryError(
                message,
                category=category,
                retryable=True,
                status_code=503,
                cause=error,
            ) from error
        raise EmailDeliveryError(
            "The SMTP connection closed during sending; delivery status is unknown.",
            category="smtp_delivery_unknown",
            uncertain=True,
            status_code=502,
            cause=error,
        ) from error
    except smtplib.SMTPException as error:
        raise EmailDeliveryError(
            "The SMTP server could not process the email.",
            category="smtp_protocol",
            status_code=502,
        ) from error

    print("[python-mailer] " + json.dumps({"event": "provider_accepted", "messageId": message["Message-ID"]}))
    return {"messageId": message["Message-ID"]}


class MailerHandler(BaseHTTPRequestHandler):
    server_version = "CETNovaPythonMailer/1.0"

    def _authorized(self):
        token = mailer_configuration()["service_token"]
        supplied = self.headers.get("Authorization", "")
        expected = f"Bearer {token}" if token else ""
        return bool(expected) and hmac.compare_digest(supplied, expected)

    def _respond(self, status, payload):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = urlparse(self.path).path
        if path == "/health":
            self._respond(200, {"status": "ok"})
            return
        if path != "/ready":
            self._respond(404, {"error": "Not found."})
            return
        if not self._authorized():
            self._respond(401, {"error": "Unauthorized."})
            return
        diagnostics = configuration_diagnostics()
        self._respond(
            200 if diagnostics["configured"] else 503,
            {
                "status": "configured" if diagnostics["configured"] else "not_configured",
                **diagnostics,
            },
        )

    def do_POST(self):
        if urlparse(self.path).path != "/send":
            self._respond(404, {"error": "Not found."})
            return
        if not self._authorized():
            self._respond(401, {"error": "Unauthorized."})
            return
        print("[python-mailer] " + json.dumps({"event": "send_request_received"}))
        try:
            content_length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self._respond(400, {"error": "Invalid content length."})
            return
        if content_length <= 0 or content_length > MAX_REQUEST_BYTES:
            self._respond(413, {"error": "Email request size is invalid."})
            return
        try:
            payload = json.loads(self.rfile.read(content_length))
            result = send_email(payload)
            self._respond(202, result)
        except (json.JSONDecodeError, UnicodeDecodeError):
            self._respond(400, {"error": "Request body must contain valid JSON."})
        except EmailDeliveryError as error:
            print("[python-mailer] " + json.dumps({
                "event": "send_failed",
                "category": error.category,
                "status": error.status_code,
                "retryable": error.retryable,
                "uncertain": error.uncertain,
                "cause_type": error.cause_type,
                "cause_errno": error.cause_errno,
                "cause_winerror": error.cause_winerror,
                "message": str(error),
            }))
            self._respond(
                error.status_code,
                {
                    "error": str(error),
                    "category": error.category,
                    "retryable": error.retryable,
                    "uncertain": error.uncertain,
                },
            )

    def log_message(self, format_string, *args):
        print(f"[python-mailer] {self.address_string()} {format_string % args}")


def main():
    load_local_environment()
    host = os.environ.get("EMAIL_SERVICE_HOST", "127.0.0.1")
    port = local_service_port()
    diagnostics = configuration_diagnostics()
    print("[python-mailer] " + json.dumps({
        "event": "startup_configuration",
        "configured": diagnostics["configured"],
        "missing": diagnostics["missing"],
    }))
    if not diagnostics["configured"]:
        raise SystemExit(1)
    server = ThreadingHTTPServer((host, port), MailerHandler)
    print(f"[python-mailer] Listening on {host}:{port}")
    server.serve_forever()


if __name__ == "__main__":
    main()
import base64
import binascii
