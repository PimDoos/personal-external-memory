"""Brands domain - schemas."""

from datetime import date, datetime
from typing import Optional

from pydantic import BaseModel


class BrandCreateRequest(BaseModel):
    """Create brand request."""

    name: str
    description: Optional[str] = None
    notes: Optional[str] = None


class BrandUpdateRequest(BaseModel):
    """Update brand request."""

    name: Optional[str] = None
    description: Optional[str] = None
    notes: Optional[str] = None


class BrandResponse(BaseModel):
    """Brand response."""

    id: int
    name: str
    description: Optional[str]
    notes: Optional[str]
    created_at: datetime
    updated_at: datetime

    class Config:
        """Pydantic config."""

        from_attributes = True


class BrandMemberEmbedded(BaseModel):
    """Embedded brand-member association."""

    brand_id: int
    person_id: int
    type: Optional[str]
    start_date: Optional[date] = None
    end_date: Optional[date] = None


class BrandLocationAssociationEmbedded(BaseModel):
    """Location association date range for a brand."""

    location_id: int
    start_date: Optional[date] = None
    end_date: Optional[date] = None


class BrandListResponse(BrandResponse):
    """Brand list payload with summary associations."""

    members: list[BrandMemberEmbedded] = []
    location_ids: list[int] = []
    location_associations: list[BrandLocationAssociationEmbedded] = []


class BrandDetailResponse(BrandListResponse):
    """Brand detail payload."""

    pass
