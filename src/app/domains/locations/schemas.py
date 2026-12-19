"""Locations domain - schemas."""

from datetime import date, datetime
from typing import Optional

from pydantic import BaseModel, Field


class LocationCreateRequest(BaseModel):
    """Create location request."""

    location_type: Optional[str] = None
    label: Optional[str] = None
    location: str
    radius: float = Field(default=50.0, gt=0)


class LocationUpdateRequest(BaseModel):
    """Update location request."""

    location_type: Optional[str] = None
    label: Optional[str] = None
    location: Optional[str] = None
    radius: float = Field(default=50.0, gt=0)


class LocationResponse(BaseModel):
    """Location response."""

    id: int
    location_type: Optional[str]
    label: Optional[str]
    location: str
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    radius: float = 50.0
    geocode_status: Optional[str] = None
    geocoded_at: Optional[datetime] = None
    created_at: datetime
    updated_at: datetime

    class Config:
        """Pydantic config."""

        from_attributes = True


class LocationAssociationResponse(BaseModel):
    """Location association response."""

    id: int
    location_id: int
    entity_type: str
    entity_id: int
    start_date: Optional[date] = None
    end_date: Optional[date] = None

    class Config:
        """Pydantic config."""

        from_attributes = True


class LocationAssociationDateRangeRequest(BaseModel):
    """Create or update a location association date range."""

    start_date: Optional[date] = None
    end_date: Optional[date] = None


class LocationDetailResponse(LocationResponse):
    """Location detail payload with associations for detail rendering."""

    associations: list[LocationAssociationResponse] = []
