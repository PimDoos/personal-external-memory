"""Social circles domain - schemas."""

from datetime import date, datetime
from typing import Optional

from pydantic import BaseModel


class SocialCircleCreateRequest(BaseModel):
    """Create social circle request."""

    name: str
    circle_type: Optional[str] = None
    description: Optional[str] = None
    notes: Optional[str] = None


class SocialCircleUpdateRequest(BaseModel):
    """Update social circle request."""

    name: Optional[str] = None
    circle_type: Optional[str] = None
    description: Optional[str] = None
    notes: Optional[str] = None


class SocialCircleResponse(BaseModel):
    """Social circle response."""

    id: int
    name: str
    circle_type: Optional[str]
    description: Optional[str]
    notes: Optional[str]
    created_at: datetime
    updated_at: datetime

    class Config:
        """Pydantic config."""

        from_attributes = True


class CircleMemberEmbedded(BaseModel):
    """Circle membership date range."""

    social_circle_id: int
    person_id: int
    start_date: date | None = None
    end_date: date | None = None


class CircleLocationAssociationEmbedded(BaseModel):
    """Location association date range for a circle."""

    location_id: int
    start_date: date | None = None
    end_date: date | None = None


class SocialCircleListResponse(SocialCircleResponse):
    """Social circle list payload with related summaries."""

    member_ids: list[int] = []
    members: list[CircleMemberEmbedded] = []
    event_ids: list[int] = []
    location_ids: list[int] = []
    location_associations: list[CircleLocationAssociationEmbedded] = []


class SocialCircleDetailResponse(SocialCircleListResponse):
    """Social circle detail payload."""

    pass
