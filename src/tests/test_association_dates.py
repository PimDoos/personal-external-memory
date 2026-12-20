"""Tests for association date ranges."""

from datetime import date

import pytest
from sqlalchemy import select

from app.domains.associations.service import (
    BrandAssociationService,
    CircleMemberService,
)
from app.domains.brands.service import BrandService
from app.domains.locations.service import LocationService
from app.domains.people.service import PersonService
from app.domains.social_circles.service import SocialCircleService
from app.infrastructure.exceptions import ValidationError
from app.infrastructure.models import (
    Brand,
    BrandAssociation,
    CircleMember,
    Location,
    LocationAssociation,
    Person,
    SocialCircle,
    User,
)


async def seed_entities(db_session):
    user = User(
        email="association-dates@example.com",
        hashed_password="hashed-password",
        is_active=True,
    )
    db_session.add(user)
    await db_session.flush()

    person = Person(user_id=user.id, first_name="Date")
    circle = SocialCircle(user_id=user.id, name="Circle")
    brand = Brand(user_id=user.id, name="Brand")
    location = Location(user_id=user.id, location="Somewhere")
    db_session.add_all([person, circle, brand, location])
    await db_session.flush()
    return user, person, circle, brand, location


@pytest.mark.asyncio
async def test_circle_membership_date_range_persists_and_validates(db_session):
    user, person, circle, _, _ = await seed_entities(db_session)
    service = CircleMemberService(db_session)
    start_date = date(2020, 1, 1)
    end_date = date(2024, 12, 31)

    member = await service.add_member_to_circle(
        circle.id, person.id, user.id, start_date, end_date
    )
    await db_session.commit()
    await service.update_member_dates(
        circle.id, person.id, user.id, start_date, None
    )

    persisted = await db_session.get(CircleMember, (circle.id, person.id))
    assert persisted is not None
    assert persisted.start_date == start_date
    assert persisted.end_date is None
    assert member.social_circle_id == circle.id
    detail = await SocialCircleService(db_session).get_detail(circle.id, user.id)
    assert detail.member_ids == [person.id]
    assert detail.members[0].start_date == start_date
    assert detail.members[0].end_date is None
    person_detail = await PersonService(db_session).get_person_detail(person.id, user.id)
    assert person_detail.circle_memberships[0].start_date == start_date
    assert person_detail.circle_memberships[0].end_date is None

    with pytest.raises(ValidationError, match="End date cannot be before start date"):
        await service.update_member_dates(
            circle.id, person.id, user.id, date(2025, 1, 1), date(2024, 12, 31)
        )


@pytest.mark.asyncio
async def test_brand_membership_date_range_persists_and_validates(db_session):
    user, person, _, brand, _ = await seed_entities(db_session)
    service = BrandAssociationService(db_session)
    start_date = date(2020, 1, 1)
    end_date = date(2024, 12, 31)

    association = await service.add_member_to_brand(
        brand.id, person.id, user.id, "employee", start_date, end_date
    )
    await db_session.commit()

    persisted = await db_session.get(BrandAssociation, (brand.id, person.id))
    assert persisted is not None
    assert persisted.start_date == start_date
    assert persisted.end_date == end_date
    assert association.type == "employee"
    detail = await BrandService(db_session).get_detail(brand.id, user.id)
    assert detail.members[0].start_date == start_date
    assert detail.members[0].end_date == end_date
    person_detail = await PersonService(db_session).get_person_detail(person.id, user.id)
    assert person_detail.brand_memberships[0].start_date == start_date
    assert person_detail.brand_memberships[0].end_date == end_date

    with pytest.raises(ValidationError, match="End date cannot be before start date"):
        await service.update_member_dates(
            brand.id,
            person.id,
            user.id,
            date(2025, 1, 1),
            date(2024, 12, 31),
        )


@pytest.mark.asyncio
async def test_location_association_date_range_persists_and_validates(db_session):
    user, person, _, _, location = await seed_entities(db_session)
    service = LocationService(db_session)
    start_date = date(2020, 1, 1)
    end_date = date(2024, 12, 31)

    await service.associate_with_entity(
        location.id, "person", person.id, user.id, start_date, end_date
    )
    await db_session.commit()
    initial = (
        await db_session.execute(
            select(LocationAssociation).where(
                LocationAssociation.location_id == location.id,
                LocationAssociation.entity_type == "person",
                LocationAssociation.entity_id == person.id,
            )
        )
    ).scalar_one()
    assert initial.start_date == start_date
    assert initial.end_date == end_date

    await service.update_association_dates(
        location.id, "person", person.id, user.id, None, end_date
    )

    persisted = (
        await db_session.execute(
            select(LocationAssociation).where(
                LocationAssociation.location_id == location.id,
                LocationAssociation.entity_type == "person",
                LocationAssociation.entity_id == person.id,
            )
        )
    ).scalar_one()
    assert persisted.start_date is None
    assert persisted.end_date == end_date
    detail = await PersonService(db_session).get_person_detail(person.id, user.id)
    assert detail.locations[0].start_date is None
    assert detail.locations[0].end_date == end_date

    with pytest.raises(ValidationError, match="End date cannot be before start date"):
        await service.update_association_dates(
            location.id,
            "person",
            person.id,
            user.id,
            date(2025, 1, 1),
            date(2024, 12, 31),
        )
