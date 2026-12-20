"""Locations domain - API routes."""

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.domains.locations.schemas import (
    LocationCreateRequest,
    LocationAssociationDateRangeRequest,
    LocationAssociationResponse,
    LocationDetailResponse,
    LocationResponse,
    LocationUpdateRequest,
)
from app.domains.locations.service import LocationService
from app.domains.locations.repository import LocationRepository
from app.infrastructure.database import get_db
from app.infrastructure.dependencies import CurrentUser
from app.infrastructure.models import LocationAssociation

router = APIRouter()


@router.post("", response_model=LocationResponse)
async def create_location(
    request: LocationCreateRequest,
    current_user: CurrentUser,
    db: AsyncSession = Depends(get_db),
) -> LocationResponse:
    """Create a new location."""
    service = LocationService(db)
    location = await service.create(current_user.id, request)
    await db.commit()
    return location


@router.get("/{location_id}", response_model=LocationDetailResponse)
async def get_location(
    location_id: int,
    current_user: CurrentUser,
    db: AsyncSession = Depends(get_db),
) -> LocationDetailResponse:
    """Get a location by ID."""
    service = LocationService(db)
    location = await service.get(location_id, current_user.id)
    location = await service.ensure_geocoded_for_response(location)
    await db.commit()
    associations = await service.get_associations_for_location(location_id, current_user.id)
    return LocationDetailResponse(
        id=location.id,
        location_type=location.location_type,
        label=location.label,
        location=location.location,
        latitude=location.latitude,
        longitude=location.longitude,
        radius=location.radius,
        geocode_status=location.geocode_status,
        geocoded_at=location.geocoded_at,
        created_at=location.created_at,
        updated_at=location.updated_at,
        associations=associations,
    )


@router.get("", response_model=list[LocationDetailResponse])
async def list_locations(
    current_user: CurrentUser,
    skip: int = Query(0, ge=0),
    limit: int | None = Query(None, ge=1, le=1000),
    db: AsyncSession = Depends(get_db),
) -> list[LocationDetailResponse]:
    """List all locations for current user."""
    repo = LocationRepository(db)
    service = LocationService(db)
    locations = await repo.list_by_user(current_user.id, skip, limit)
    for location in locations:
        await service.ensure_geocoded_for_response(location)

    location_ids = [location.id for location in locations]
    associations_by_location_id: dict[int, list[LocationAssociation]] = {
        location_id: [] for location_id in location_ids
    }
    if location_ids:
        association_stmt = select(LocationAssociation).where(
            LocationAssociation.location_id.in_(location_ids)
        )
        association_result = await db.execute(association_stmt)
        for association in association_result.scalars().all():
            associations_by_location_id.setdefault(association.location_id, []).append(association)

    await db.commit()
    return [
        LocationDetailResponse(
            id=location.id,
            location_type=location.location_type,
            label=location.label,
            location=location.location,
            latitude=location.latitude,
            longitude=location.longitude,
            radius=location.radius,
            geocode_status=location.geocode_status,
            geocoded_at=location.geocoded_at,
            created_at=location.created_at,
            updated_at=location.updated_at,
            associations=associations_by_location_id.get(location.id, []),
        )
        for location in locations
    ]


@router.put("/{location_id}", response_model=LocationResponse)
async def update_location(
    location_id: int,
    request: LocationUpdateRequest,
    current_user: CurrentUser,
    db: AsyncSession = Depends(get_db),
) -> LocationResponse:
    """Update a location."""
    service = LocationService(db)
    location = await service.update(location_id, current_user.id, request)
    await db.commit()
    return location


@router.delete("/{location_id}")
async def delete_location(
    location_id: int,
    current_user: CurrentUser,
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Delete a location."""
    service = LocationService(db)
    await service.delete(location_id, current_user.id)
    await db.commit()
    return {"message": "Location deleted successfully"}


@router.post("/{location_id}/associate/{entity_type}/{entity_id}")
async def associate_location(
    location_id: int,
    entity_type: str,
    entity_id: int,
    current_user: CurrentUser,
    request: LocationAssociationDateRangeRequest | None = None,
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Associate a location with an entity."""
    service = LocationService(db)
    await service.associate_with_entity(
        location_id,
        entity_type,
        entity_id,
        current_user.id,
        request.start_date if request else None,
        request.end_date if request else None,
    )
    await db.commit()
    return {"message": "Location associated successfully"}


@router.put(
    "/{location_id}/associate/{entity_type}/{entity_id}",
    response_model=LocationAssociationResponse,
)
async def update_location_association_dates(
    location_id: int,
    entity_type: str,
    entity_id: int,
    request: LocationAssociationDateRangeRequest,
    current_user: CurrentUser,
    db: AsyncSession = Depends(get_db),
) -> LocationAssociationResponse:
    """Update a location association's date range."""
    service = LocationService(db)
    association = await service.update_association_dates(
        location_id,
        entity_type,
        entity_id,
        current_user.id,
        request.start_date,
        request.end_date,
    )
    await db.commit()
    return association


@router.delete("/{location_id}/associate/{entity_type}/{entity_id}")
async def remove_location_association(
    location_id: int,
    entity_type: str,
    entity_id: int,
    current_user: CurrentUser,
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Remove association between location and entity."""
    service = LocationService(db)
    await service.remove_association(location_id, entity_type, entity_id, current_user.id)
    await db.commit()
    return {"message": "Location association removed successfully"}
