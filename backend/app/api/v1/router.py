from fastapi import APIRouter

from app.api.v1.endpoints import (
    admin,
    admin_auth,
    admin_config,
    admin_team,
    invites,
    public,
    public_company,
    public_config,
    public_demo,
    superadmin,
    webhooks,
)

api_router = APIRouter()
api_router.include_router(public_config.router)
api_router.include_router(public_company.router)
api_router.include_router(public_demo.router)  # раньше public: /public/demo-login не slug
api_router.include_router(public.router)
api_router.include_router(invites.router)
api_router.include_router(admin_auth.router)
api_router.include_router(admin_team.router)
api_router.include_router(admin.router)
api_router.include_router(admin_config.router)
api_router.include_router(superadmin.auth_router)
api_router.include_router(superadmin.router)
api_router.include_router(webhooks.router)
