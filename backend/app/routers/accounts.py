from fastapi import APIRouter, Depends, HTTPException, UploadFile, File, status
from sqlalchemy.orm import Session
from typing import Optional
import os, uuid, aiofiles
from datetime import datetime
from ..database import get_db
from ..models.user import User
from ..models.account import Account, AccountMovement
from ..models.viatico import Viatico, ViaticoStatus
from ..models.movement_photo import MovementPhoto
from ..schemas.account import AccountInit, AccountOut, MovementCreate, MovementUpdate, MovementOut
from .auth import get_current_user
from ..core.config import settings

router = APIRouter(prefix="/account", tags=["cuenta corriente"])


def period_start(user_id: int, db: Session) -> Optional[datetime]:
    """Inicio del período actual de la cuenta corriente = cierre del último viático.

    Al cerrar un viático la CC vuelve a cero: el saldo base pasa a $0 y lo anterior
    queda como historial (se conserva, pero fuera del período y del saldo). Todo lo
    registrado después del cierre —incluso antes de crear el viático siguiente— cuenta
    para el período nuevo. Sin ningún viático cerrado no hay corte (todo cuenta).
    """
    last = db.query(Viatico).filter(
        Viatico.user_id == user_id,
        Viatico.status == ViaticoStatus.cerrado,
        Viatico.fecha_cierre.isnot(None),
    ).order_by(Viatico.fecha_cierre.desc()).first()
    return last.fecha_cierre if last else None


def movements_in_period(account: Account, start: Optional[datetime]) -> list:
    if start is None:
        return list(account.movements)
    return [m for m in account.movements if m.created_at and m.created_at >= start]


def calc_saldo(account: Account, start: Optional[datetime]) -> float:
    """Saldo base del período + movimientos del período."""
    saldo = account.saldo_inicial
    for m in movements_in_period(account, start):
        if m.tipo == "ingreso":
            saldo += m.monto
        else:
            saldo -= m.monto
    return saldo


def _get_account(user: User, db: Session) -> Account:
    account = db.query(Account).filter(Account.user_id == user.id).first()
    if not account:
        raise HTTPException(status_code=404, detail="Cuenta corriente no inicializada")
    return account


def _build_account_out(account: Account, db: Session) -> AccountOut:
    start = period_start(account.user_id, db)
    return AccountOut.model_validate({
        "id": account.id,
        "user_id": account.user_id,
        "saldo_inicial": account.saldo_inicial,
        "saldo_actual": calc_saldo(account, start),
        "periodo_inicio": start,
        "movements": account.movements,
    })


# ── Inicializar cuenta ────────────────────────────────────────────────────────

@router.post("/init", response_model=Optional[AccountOut])
def init_account(data: AccountInit, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    existing = db.query(Account).filter(Account.user_id == current_user.id).first()
    if existing:
        raise HTTPException(status_code=400, detail="Cuenta ya inicializada")
    account = Account(user_id=current_user.id, saldo_inicial=data.saldo_inicial)
    db.add(account)
    db.commit()
    db.refresh(account)
    return _build_account_out(account, db)


@router.put("/saldo", response_model=AccountOut)
def update_saldo(data: AccountInit, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    account = _get_account(current_user, db)
    account.saldo_inicial = data.saldo_inicial
    db.commit()
    db.refresh(account)
    return _build_account_out(account, db)


@router.get("", response_model=Optional[AccountOut])
def get_account(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    account = db.query(Account).filter(Account.user_id == current_user.id).first()
    if not account:
        return None
    return _build_account_out(account, db)


# ── Movimientos ───────────────────────────────────────────────────────────────

@router.post("/movements", response_model=MovementOut, status_code=status.HTTP_201_CREATED)
def add_movement(data: MovementCreate, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    if data.tipo not in ("giro", "compra", "ingreso"):
        raise HTTPException(status_code=400, detail="Tipo debe ser: giro, compra o ingreso")
    account = _get_account(current_user, db)
    mv = AccountMovement(
        account_id=account.id,
        tipo=data.tipo,
        concepto=data.concepto,
        monto=data.monto,
        fecha=data.fecha or datetime.utcnow(),
    )
    db.add(mv)
    db.commit()
    db.refresh(mv)
    return mv


@router.put("/movements/{mv_id}", response_model=MovementOut)
def update_movement(mv_id: int, data: MovementUpdate, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    account = _get_account(current_user, db)
    mv = db.query(AccountMovement).filter(AccountMovement.id == mv_id, AccountMovement.account_id == account.id).first()
    if not mv:
        raise HTTPException(status_code=404, detail="Movimiento no encontrado")
    for field, value in data.model_dump(exclude_none=True).items():
        setattr(mv, field, value)
    db.commit()
    db.refresh(mv)
    return mv


@router.delete("/movements/{mv_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_movement(mv_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    account = _get_account(current_user, db)
    mv = db.query(AccountMovement).filter(AccountMovement.id == mv_id, AccountMovement.account_id == account.id).first()
    if not mv:
        raise HTTPException(status_code=404, detail="Movimiento no encontrado")
    db.delete(mv)
    db.commit()


@router.get("/movements/{mv_id}/fotos")
def list_fotos_movement(mv_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    account = _get_account(current_user, db)
    mv = db.query(AccountMovement).filter(AccountMovement.id == mv_id, AccountMovement.account_id == account.id).first()
    if not mv:
        raise HTTPException(status_code=404, detail="Movimiento no encontrado")
    photos = db.query(MovementPhoto).filter(MovementPhoto.movement_type=="cc", MovementPhoto.movement_id==mv_id).all()
    all_fotos = []
    if mv.foto_path: all_fotos.append({"id": 0, "path": mv.foto_path})
    all_fotos += [{"id": p.id, "path": p.foto_path} for p in photos]
    return all_fotos


@router.post("/movements/{mv_id}/fotos/add")
async def add_foto_movement(mv_id: int, foto: UploadFile = File(...), db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    account = _get_account(current_user, db)
    mv = db.query(AccountMovement).filter(AccountMovement.id == mv_id, AccountMovement.account_id == account.id).first()
    if not mv:
        raise HTTPException(status_code=404, detail="Movimiento no encontrado")
    ext = os.path.splitext(foto.filename)[1] or ".jpg"
    filename = f"acc_{mv_id}_x{uuid.uuid4().hex[:8]}{ext}"
    path = os.path.join(settings.UPLOADS_DIR, filename)
    os.makedirs(settings.UPLOADS_DIR, exist_ok=True)
    async with aiofiles.open(path, "wb") as f:
        await f.write(await foto.read())
    photo = MovementPhoto(movement_type="cc", movement_id=mv_id, foto_path=filename)
    db.add(photo)
    db.commit()
    return {"id": photo.id, "path": filename}


@router.delete("/movements/{mv_id}/fotos/{foto_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_foto_movement(mv_id: int, foto_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    account = _get_account(current_user, db)
    db.query(AccountMovement).filter(AccountMovement.id==mv_id, AccountMovement.account_id==account.id).first() or \
        (_ for _ in ()).throw(HTTPException(404, "Movimiento no encontrado"))
    photo = db.query(MovementPhoto).filter(MovementPhoto.id==foto_id, MovementPhoto.movement_type=="cc").first()
    if not photo: raise HTTPException(404, "Foto no encontrada")
    try: os.remove(os.path.join(settings.UPLOADS_DIR, photo.foto_path))
    except: pass
    db.delete(photo); db.commit()


@router.post("/movements/{mv_id}/foto", response_model=MovementOut)
async def upload_foto_movement(mv_id: int, foto: UploadFile = File(...), db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    account = _get_account(current_user, db)
    mv = db.query(AccountMovement).filter(AccountMovement.id == mv_id, AccountMovement.account_id == account.id).first()
    if not mv:
        raise HTTPException(status_code=404, detail="Movimiento no encontrado")
    ext = os.path.splitext(foto.filename)[1] or ".jpg"
    filename = f"acc_{mv_id}_{uuid.uuid4().hex}{ext}"
    path = os.path.join(settings.UPLOADS_DIR, filename)
    os.makedirs(settings.UPLOADS_DIR, exist_ok=True)
    async with aiofiles.open(path, "wb") as f:
        await f.write(await foto.read())
    mv.foto_path = filename
    db.commit()
    db.refresh(mv)
    return mv
