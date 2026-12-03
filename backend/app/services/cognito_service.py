"""AWS Cognito client service for user sign-up, OTP email verification, and sign-in."""

import base64
import hashlib
import hmac
import json
from typing import Any, Dict, List

import boto3
from botocore import UNSIGNED
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError
from fastapi import HTTPException, status

from app.config import get_settings
from app.services.aws_clients import _boto_kwargs


class CognitoService:
    """Wraps AWS Cognito App Client flows and optional IAM-signed admin provisioning."""

    def __init__(self, client=None):
        self._settings = get_settings()
        self._injected_client = client
        self._client = client
        self._admin_client = None

    def _get_client(self):
        if self._client is not None:
            return self._client
        region = (self._settings.cognito_region or self._settings.aws_region or "ap-south-2").strip()
        self._client = boto3.client(
            "cognito-idp",
            region_name=region,
            config=Config(signature_version=UNSIGNED),
        )
        return self._client

    def _get_admin_client(self):
        if self._injected_client is not None:
            return self._injected_client
        if self._admin_client is None:
            kwargs = _boto_kwargs(ignore_dynamodb_endpoint=True)
            kwargs.pop("endpoint_url", None)
            region = (self._settings.cognito_region or self._settings.aws_region or "ap-south-2").strip()
            kwargs["region_name"] = region
            self._admin_client = boto3.client("cognito-idp", **kwargs)
        return self._admin_client

    def _require_configured(self) -> tuple[str, str]:
        pool_id = (self._settings.cognito_user_pool_id or "").strip()
        client_id = (self._settings.cognito_client_id or "").strip()
        if not pool_id or not client_id:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=(
                    "AWS Cognito is not configured yet. Set COGNITO_USER_POOL_ID and "
                    "COGNITO_CLIENT_ID in environment variables."
                ),
            )
        return pool_id, client_id

    def _secret_hash(self, username: str) -> str | None:
        secret = (self._settings.cognito_client_secret or "").strip()
        if not secret:
            return None
        _, client_id = self._require_configured()
        dig = hmac.new(
            secret.encode("utf-8"),
            f"{username}{client_id}".encode("utf-8"),
            hashlib.sha256,
        ).digest()
        return base64.b64encode(dig).decode("utf-8")

    def sign_up(
        self,
        email: str,
        password: str,
        name: str,
        mobile_number: str = "",
    ) -> Dict[str, Any]:
        """Register a new user in AWS Cognito and trigger email OTP verification."""
        _, client_id = self._require_configured()
        normalized_email = email.strip().lower()
        base_attrs = [
            {"Name": "email", "Value": normalized_email},
            {"Name": "name", "Value": name.strip()},
        ]
        attrs = list(base_attrs)
        if mobile_number.strip():
            attrs.append({"Name": "phone_number", "Value": mobile_number.strip()})

        params: Dict[str, Any] = {
            "ClientId": client_id,
            "Username": normalized_email,
            "Password": password,
            "UserAttributes": attrs,
        }
        secret_hash = self._secret_hash(normalized_email)
        if secret_hash:
            params["SecretHash"] = secret_hash

        try:
            resp = self._get_client().sign_up(**params)
        except ClientError as exc:
            code = exc.response.get("Error", {}).get("Code", "CognitoError")
            msg = exc.response.get("Error", {}).get("Message", str(exc))
            if (
                mobile_number.strip()
                and code in ("NotAuthorizedException", "InvalidParameterException")
                and "phone_number" in msg.lower()
                and "unauthorized" in msg.lower()
            ):
                params["UserAttributes"] = base_attrs
                resp = self._get_client().sign_up(**params)
            elif code == "UsernameExistsException":
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="An account with this email already exists. Sign in or confirm your OTP code.",
                ) from exc
            elif code in ("InvalidPasswordException", "InvalidParameterException"):
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=msg) from exc
            else:
                raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=msg) from exc
        except BotoCoreError as exc:
            raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc

        return {
            "user_sub": resp.get("UserSub", normalized_email),
            "user_confirmed": bool(resp.get("UserConfirmed", False)),
            "delivery": resp.get("CodeDeliveryDetails", {}),
        }

    def provision_tutor_user(
        self,
        email: str,
        password: str,
        name: str,
        mobile_number: str = "",
    ) -> Dict[str, Any]:
        """Configure a tutor account in Cognito (admin create + permanent password, or sign_up OTP fallback)."""
        pool_id, _ = self._require_configured()
        normalized_email = email.strip().lower()
        attrs = [
            {"Name": "email", "Value": normalized_email},
            {"Name": "email_verified", "Value": "true"},
            {"Name": "name", "Value": name.strip()},
        ]
        if mobile_number.strip():
            attrs.append({"Name": "phone_number", "Value": mobile_number.strip()})

        has_aws_creds = bool(
            (self._settings.aws_access_key_id or "").strip()
            and (self._settings.aws_secret_access_key or "").strip()
        )
        if has_aws_creds or self._injected_client is not None:
            admin_client = self._get_admin_client()
            if hasattr(admin_client, "admin_create_user") and hasattr(admin_client, "admin_set_user_password"):
                try:
                    resp = admin_client.admin_create_user(
                        UserPoolId=pool_id,
                        Username=normalized_email,
                        UserAttributes=attrs,
                        TemporaryPassword=password,
                        MessageAction="SUPPRESS",
                    )
                    admin_client.admin_set_user_password(
                        UserPoolId=pool_id,
                        Username=normalized_email,
                        Password=password,
                        Permanent=True,
                    )
                    user_attrs = {
                        a["Name"]: a["Value"]
                        for a in resp.get("User", {}).get("Attributes", [])
                    }
                    return {
                        "user_sub": user_attrs.get("sub", normalized_email),
                        "user_confirmed": True,
                        "delivery": {},
                        "provision_mode": "admin",
                    }
                except ClientError as exc:
                    code = exc.response.get("Error", {}).get("Code", "CognitoError")
                    msg = exc.response.get("Error", {}).get("Message", str(exc))
                    if code == "UsernameExistsException":
                        raise HTTPException(
                            status_code=status.HTTP_409_CONFLICT,
                            detail="An account with this email already exists. Use another email.",
                        ) from exc
                    if code in ("InvalidPasswordException", "InvalidParameterException"):
                        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=msg) from exc
                    if code not in (
                        "AccessDeniedException",
                        "UnrecognizedClientException",
                        "NotAuthorizedException",
                        "MissingAuthenticationTokenException",
                    ):
                        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=msg) from exc
                except BotoCoreError:
                    pass

        fallback = self.sign_up(normalized_email, password, name, mobile_number)
        return {
            **fallback,
            "provision_mode": "otp",
        }

    def delete_user(self, email: str) -> bool:
        """Best-effort removal of a user from AWS Cognito when admin IAM credentials are available."""
        normalized_email = (email or "").strip().lower()
        if not normalized_email:
            return False
        pool_id = (self._settings.cognito_user_pool_id or "").strip()
        if not pool_id and self._injected_client is None:
            return False
        has_aws_creds = bool(
            (self._settings.aws_access_key_id or "").strip()
            and (self._settings.aws_secret_access_key or "").strip()
        )
        if not has_aws_creds and self._injected_client is None:
            return False
        admin_client = self._get_admin_client()
        if not hasattr(admin_client, "admin_delete_user"):
            return False
        try:
            admin_client.admin_delete_user(
                UserPoolId=pool_id or "test-pool",
                Username=normalized_email,
            )
            return True
        except (ClientError, BotoCoreError):
            return False

    def confirm_sign_up(self, email: str, code: str) -> Dict[str, Any]:
        """Confirm email address using the OTP code emailed by AWS Cognito."""
        _, client_id = self._require_configured()
        normalized_email = email.strip().lower()
        params: Dict[str, Any] = {
            "ClientId": client_id,
            "Username": normalized_email,
            "ConfirmationCode": code.strip(),
        }
        secret_hash = self._secret_hash(normalized_email)
        if secret_hash:
            params["SecretHash"] = secret_hash

        try:
            self._get_client().confirm_sign_up(**params)
        except ClientError as exc:
            code_err = exc.response.get("Error", {}).get("Code", "CognitoError")
            msg = exc.response.get("Error", {}).get("Message", str(exc))
            if code_err in ("CodeMismatchException", "ExpiredCodeException", "NotAuthorizedException"):
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=msg) from exc
            if code_err == "UserNotFoundException":
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=msg) from exc
            raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=msg) from exc
        except BotoCoreError as exc:
            raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc

        return {"email": normalized_email, "confirmed": True}

    def resend_confirmation_code(self, email: str) -> Dict[str, Any]:
        """Resend Cognito email OTP confirmation code."""
        _, client_id = self._require_configured()
        normalized_email = email.strip().lower()
        params: Dict[str, Any] = {
            "ClientId": client_id,
            "Username": normalized_email,
        }
        secret_hash = self._secret_hash(normalized_email)
        if secret_hash:
            params["SecretHash"] = secret_hash

        try:
            resp = self._get_client().resend_confirmation_code(**params)
        except ClientError as exc:
            msg = exc.response.get("Error", {}).get("Message", str(exc))
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=msg) from exc
        except BotoCoreError as exc:
            raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc

        return {"email": normalized_email, "delivery": resp.get("CodeDeliveryDetails", {})}

    def sign_in(self, email: str, password: str) -> Dict[str, Any]:
        """Authenticate email + password with Cognito USER_PASSWORD_AUTH and validate email_verified."""
        _, client_id = self._require_configured()
        normalized_email = email.strip().lower()
        auth_params: Dict[str, str] = {
            "USERNAME": normalized_email,
            "PASSWORD": password,
        }
        secret_hash = self._secret_hash(normalized_email)
        if secret_hash:
            auth_params["SECRET_HASH"] = secret_hash

        client = self._get_client()
        try:
            auth_resp = client.initiate_auth(
                ClientId=client_id,
                AuthFlow="USER_PASSWORD_AUTH",
                AuthParameters=auth_params,
            )
        except ClientError as exc:
            code = exc.response.get("Error", {}).get("Code", "CognitoError")
            msg = exc.response.get("Error", {}).get("Message", str(exc))
            if code == "UserNotConfirmedException":
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail={
                        "message": "Email not verified yet. Enter the verification code sent to your inbox.",
                        "code": "USER_NOT_CONFIRMED",
                    },
                ) from exc
            if code in ("NotAuthorizedException", "UserNotFoundException"):
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Invalid email or password.",
                ) from exc
            raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=msg) from exc
        except BotoCoreError as exc:
            raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc

        if auth_resp.get("ChallengeName"):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Additional authentication challenge required: {auth_resp['ChallengeName']}",
            )

        auth_result = auth_resp.get("AuthenticationResult", {})
        access_token = auth_result.get("AccessToken")
        if not access_token:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Authentication service did not return an access token.",
            )

        try:
            user_info = client.get_user(AccessToken=access_token)
        except ClientError as exc:
            msg = exc.response.get("Error", {}).get("Message", str(exc))
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=msg) from exc

        attrs = {a["Name"]: a["Value"] for a in user_info.get("UserAttributes", [])}
        email_verified = str(attrs.get("email_verified", "false")).lower() == "true"
        if not email_verified:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail={
                    "message": "Email verification is required before portal sign-in.",
                    "code": "EMAIL_NOT_VERIFIED",
                },
            )

        groups = _extract_cognito_groups(auth_result)
        return {
            "sub": attrs.get("sub", normalized_email),
            "email": (attrs.get("email") or normalized_email).strip().lower(),
            "name": attrs.get("name") or normalized_email.split("@")[0],
            "mobile_number": attrs.get("phone_number", ""),
            "groups": groups,
            "email_verified": True,
        }

    def change_password(self, email: str, current_password: str, new_password: str) -> Dict[str, Any]:
        """Verify current password via USER_PASSWORD_AUTH and update the user's password."""
        _, client_id = self._require_configured()
        normalized_email = email.strip().lower()
        auth_params: Dict[str, str] = {
            "USERNAME": normalized_email,
            "PASSWORD": current_password,
        }
        secret_hash = self._secret_hash(normalized_email)
        if secret_hash:
            auth_params["SECRET_HASH"] = secret_hash

        client = self._get_client()
        try:
            auth_resp = client.initiate_auth(
                ClientId=client_id,
                AuthFlow="USER_PASSWORD_AUTH",
                AuthParameters=auth_params,
            )
            access_token = auth_resp.get("AuthenticationResult", {}).get("AccessToken")
            if not access_token:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Unable to verify your current password.",
                )
            client.change_password(
                PreviousPassword=current_password,
                ProposedPassword=new_password,
                AccessToken=access_token,
            )
        except ClientError as exc:
            code = exc.response.get("Error", {}).get("Code", "CognitoError")
            msg = exc.response.get("Error", {}).get("Message", str(exc))
            if code in ("NotAuthorizedException", "UserNotFoundException"):
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Current password is incorrect.",
                ) from exc
            if code in ("InvalidPasswordException", "InvalidParameterException"):
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=msg) from exc
            if code == "LimitExceededException":
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail="Too many password attempts. Please try again later.",
                ) from exc
            raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=msg) from exc
        except BotoCoreError as exc:
            raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc

        return {"changed": True}


def _extract_cognito_groups(auth_result: Dict[str, Any]) -> List[str]:
    """Extract normalized Cognito group names from verified IdToken/AccessToken payloads."""
    seen: set[str] = set()
    groups: List[str] = []
    for token_key in ("IdToken", "AccessToken"):
        raw_token = auth_result.get(token_key) or ""
        parts = raw_token.split(".")
        if len(parts) < 2:
            continue
        try:
            segment = parts[1]
            padded = segment + "=" * (-len(segment) % 4)
            claims = json.loads(base64.urlsafe_b64decode(padded).decode("utf-8"))
        except Exception:
            continue
        raw_groups = claims.get("cognito:groups")
        if not isinstance(raw_groups, list):
            continue
        for grp in raw_groups:
            if isinstance(grp, str):
                norm = grp.strip().lower()
                if norm and norm not in seen:
                    seen.add(norm)
                    groups.append(norm)
    return groups
