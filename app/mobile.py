"""Optional private-LAN TLS endpoint. Never mount account or task routes here."""
from datetime import datetime, timedelta, timezone
from ipaddress import ip_address, ip_network
from threading import Thread
import os
import socket
import time

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi import FastAPI
import uvicorn

from app.api.v1.qq import devices
from app.api.v1.sync import gateway


def certificate(folder, ip):
    cert_path = folder / "phone.crt"
    key_path = folder / "phone.key"
    now = datetime.now(timezone.utc)
    if cert_path.exists() and key_path.exists():
        previous = x509.load_pem_x509_certificate(cert_path.read_bytes())
        names = previous.extensions.get_extension_for_class(
            x509.SubjectAlternativeName
        ).value
        if ip in names.get_values_for_type(
            x509.IPAddress
        ) and previous.not_valid_after_utc > now + timedelta(days=1):
            return previous
    key = ec.generate_private_key(ec.SECP256R1())
    name = x509.Name([x509.NameAttribute(x509.NameOID.COMMON_NAME, "TaskFlow LAN")])
    cert = (
        x509.CertificateBuilder()
        .issuer_name(name)
        .subject_name(name)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - timedelta(minutes=5))
        .not_valid_after(now + timedelta(days=365))
        .add_extension(
            x509.SubjectAlternativeName([x509.IPAddress(ip)]), critical=False
        )
        .sign(key, hashes.SHA256())
    )
    key_path.write_bytes(
        key.private_bytes(
            serialization.Encoding.PEM,
            serialization.PrivateFormat.PKCS8,
            serialization.NoEncryption(),
        )
    )
    key_path.chmod(0o600)
    cert_path.write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    return cert


def gateway_app():
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    app.state.mobile = True
    app.include_router(devices, prefix="/api/v1")
    app.include_router(gateway, prefix="/api/v1")
    return app


def start_gateway(folder):
    ranges = [ip_network(r) for r in ("192.168.0.0/16", "10.0.0.0/8", "172.16.0.0/12")]
    candidates = [
        a
        for a in socket.gethostbyname_ex(socket.gethostname())[2]
        if any(ip_address(a) in n for n in ranges)
    ]
    if not candidates:
        raise SystemExit("没有找到局域网 IPv4，请先连接家庭 Wi-Fi。")
    print("仅在可信私人网络使用。可用地址", ", ".join(candidates))
    chosen = (
        input("输入与手机同一网络的本机 IP（回车使用 " + candidates[0] + "） ").strip() or candidates[0]
    )
    if chosen not in candidates:
        raise SystemExit("请选择上面列出的地址")
    cert = certificate(folder, ip_address(chosen))
    app = gateway_app()
    server = uvicorn.Server(
        uvicorn.Config(
            app,
            host=chosen,
            port=8766,
            ssl_keyfile=str(folder / "phone.key"),
            ssl_certfile=str(folder / "phone.crt"),
            proxy_headers=False,
            access_log=False,
        )
    )
    worker = Thread(target=server.run, daemon=True)
    worker.start()
    for _ in range(100):
        if server.started:
            break
        if not worker.is_alive():
            raise SystemExit("手机同步端口无法启动")
        time.sleep(0.05)
    if not server.started:
        raise SystemExit("手机同步启动超时")
    os.environ["TF_MOBILE_IP"] = chosen
    os.environ["TF_MOBILE_PIN"] = cert.fingerprint(hashes.SHA256()).hex()
