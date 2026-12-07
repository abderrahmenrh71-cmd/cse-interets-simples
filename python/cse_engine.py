"""Moteur de simulation du Compte Spécial d'Épargne (CSE) — Intérêt Simple."""
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Set


@dataclass
class Mouvement:
    date_op: date
    sens: str  # "credit" ou "debit"
    montant: float
    libelle: str = ""


def decaler_jours_ouvrables(d: date, nb_jours: int, direction: int, feries: Set[date]) -> date:
    courante = d
    restant = nb_jours
    while restant > 0:
        courante += timedelta(days=direction)
        if courante.weekday() != 6 and courante not in feries:
            restant -= 1
    return courante


def interet_simple(solde: float, taux_pct: float, jours: int, base: int = 365) -> float:
    if solde <= 0 or jours <= 0:
        return 0.0
    return solde * (taux_pct / 100.0) * (jours / base)


def taux_reel(taux_nominal_pct: float, inflation_pct: float) -> float:
    i = taux_nominal_pct / 100.0
    j = inflation_pct / 100.0
    return ((i - j) / (1.0 + j)) * 100.0


if __name__ == "__main__":
    d_val = decaler_jours_ouvrables(date(2026, 1, 15), 7, 1, set())
    print("Date de valeur versement du 15/01/2026 (+7j ouvrables) :", d_val)
    print("Taux réel (i=6%, j=2.5%) :", f"{taux_reel(6.0, 2.5):.2f}%")
