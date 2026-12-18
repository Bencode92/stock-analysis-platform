/**
 * fiscal-optimizer.js - Module de simulation patrimoniale complète
 * TradePulse Finance Intelligence Platform
 * 
 * Version 5.1 - Fix PASS_PAR_ANNEE scope + Template pédagogique
 */

const PatrimoineSimulator = (function() {
    const PASS_PAR_ANNEE = { 2024: 46368, 2025: 47100, 2026: 48060 };
    let ANNEE_SIMULATION = 2026;
    let PASS_REF = PASS_PAR_ANNEE[ANNEE_SIMULATION];

    function getPlafondsPER() {
        const pass = PASS_PAR_ANNEE[ANNEE_SIMULATION] || PASS_PAR_ANNEE[2026];
        // Salarié : le plafond des versements N est calculé sur les revenus N-1
        // avec le PASS N-1 (avis N). Ex. versements 2026 → PASS 2025 → 4 710 / 37 680.
        const passN1 = PASS_PAR_ANNEE[ANNEE_SIMULATION - 1] || pass;
        return {
            SALARIE_MIN: Math.round(passN1 * 0.10),
            SALARIE_MAX: Math.round(passN1 * 0.10 * 8),
            TNS_MIN: Math.round(pass * 0.10),
            TNS_MAX: Math.round(pass * 0.10 * 8 + pass * 0.15 * 7)
        };
    }

    // Barèmes IR. rev2025 = loi de finances 2026 (en vigueur).
    // rev2026 = PROJET de loi de finances 2027, art. 2 : indexation +2,1 % (non voté au 03/12/2026).
    const BAREMES = {
        rev2025: { label: 'revenus 2025 (loi de finances 2026, en vigueur)', projet: false,
            tranches: [11600, 29579, 84577, 181917], qf: 1759, abat: { plafond: 14171, plancher: 495 } },
        rev2026: { label: 'revenus 2026 (projet de loi de finances 2027, +2,1 %, non vot\u00E9)', projet: true,
            tranches: [11844, 30200, 86353, 185737], qf: 1796, abat: { plafond: 14469, plancher: 505 } }
    };
    const TAUX_TRANCHES = [0, 0.11, 0.30, 0.41, 0.45];
    let BAREME_ACTIF = 'rev2025';
    let TRANCHES_IMPOT, PLAFOND_QF_DEMI_PART;
    const ABATTEMENT_FRAIS_PRO = { taux: 0.10, plafond: 14171, plancher: 495 };
    function setBareme(cle) {
        const b = BAREMES[cle] || BAREMES.rev2025;
        BAREME_ACTIF = BAREMES[cle] ? cle : 'rev2025';
        const bornes = [0, ...b.tranches, Infinity];
        TRANCHES_IMPOT = TAUX_TRANCHES.map((taux, i) => ({ min: bornes[i], max: bornes[i + 1], taux }));
        PLAFOND_QF_DEMI_PART = b.qf;
        ABATTEMENT_FRAIS_PRO.plafond = b.abat.plafond;
        ABATTEMENT_FRAIS_PRO.plancher = b.abat.plancher;
    }
    function getBareme() { return { cle: BAREME_ACTIF, ...BAREMES[BAREME_ACTIF] }; }
    setBareme('rev2025');
    const TAUX_CSG_DEDUCTIBLE = 0.068;

    const CHARGES_PAR_TYPE = {
        // salarie/cadre/fonctionnaire : valeurs de repli quand le brut est inconnu (calcul réel par cotisationsDeductiblesSalarie)
        salarie: 0.18, cadre: 0.18, fonctionnaire: 0.165, independant: 0.45, dividendes: 0.186, // LFSS 2026
        microEntrepreneur: { service: 0.22, commercial: 0.123, artisanal: 0.123 }
    };

    const CONFIG_DEFAUT = {
        typeRevenu: 'salarie', taux_charges: CHARGES_PAR_TYPE.salarie, per_pourcentage: 0.10, nbParts: 1,
        budget: { loyer: 0, quotidien: 0, extra: 0, investAuto: 0 },
        allocation: { etf: 0.40, assuranceVie: 0.25, scpi: 0.15, crypto: 0.10, autres: 0.10 },
        perPlafondsReportables: { n1: 0, n2: 0, n3: 0 }
    };

    let state = {
        revenuBrut: 0, typeRevenu: CONFIG_DEFAUT.typeRevenu, tauxCharges: CONFIG_DEFAUT.taux_charges,
        perPourcentage: CONFIG_DEFAUT.per_pourcentage, nbParts: CONFIG_DEFAUT.nbParts,
        budget: {...CONFIG_DEFAUT.budget}, allocation: {...CONFIG_DEFAUT.allocation},
        perPlafondsReportables: {...CONFIG_DEFAUT.perPlafondsReportables},
        resultats: {
            netImposableSansPER: 0, netImposableAvecPER: 0, perVersement: 0, perDeductible: 0, perNonDeductible: 0,
            impotSansPER: 0, impotAvecPER: 0, gainFiscal: 0, netDispoSansPER: 0, netDispoAvecPER: 0,
            patrimoineGlobal: 0, tauxMoyenSansPER: 0, tauxMoyenAvecPER: 0, plafondPERActuel: 0, plafondPERTotalDispo: 0,
            perUtilisationParAnnee: { n3: 0, n2: 0, n1: 0, n: 0 }, perPlafondsRestants: { n3: 0, n2: 0, n1: 0, n: 0 },
            depensesTotales: 0, epargneTotale: 0, tauxEpargne: 0, montantDispo: 0,
            allocations: { etf: 0, assuranceVie: 0, scpi: 0, crypto: 0, autres: 0 }
        }
    };

    function setAnnee(a) { if (PASS_PAR_ANNEE[a]) { ANNEE_SIMULATION = a; PASS_REF = PASS_PAR_ANNEE[a]; } }

    function calculerAbattementFraisPro(revenuNetCharges, typeRevenu) {
        if (typeRevenu === 'independant' || typeRevenu === 'microEntrepreneur') return 0;
        const ab = revenuNetCharges * ABATTEMENT_FRAIS_PRO.taux;
        return Math.round(Math.max(ABATTEMENT_FRAIS_PRO.plancher, Math.min(ab, ABATTEMENT_FRAIS_PRO.plafond)));
    }

    function calculerImpot(revenuImposable, nbParts) {
        const parts = nbParts || state.nbParts || 1;
        const partsBase = parts <= 2 ? parts : 2;
        const demiPartsSupp = (parts - partsBase) * 2;
        const impotAvecQF = _calculerImpotBrut(revenuImposable, parts);
        const impotSansQF = _calculerImpotBrut(revenuImposable, partsBase);
        const avantageQF = impotSansQF - impotAvecQF;
        const plafondAvantage = demiPartsSupp * PLAFOND_QF_DEMI_PART;
        if (avantageQF > plafondAvantage && demiPartsSupp > 0) return Math.round(Math.max(0, impotSansQF - plafondAvantage));
        return Math.round(impotAvecQF);
    }

    function _calculerImpotBrut(revenuImposable, parts) {
        const rpp = revenuImposable / parts;
        let ipp = 0;
        for (let i = 1; i < TRANCHES_IMPOT.length; i++) {
            if (rpp > TRANCHES_IMPOT[i-1].max) {
                ipp += (Math.min(rpp, TRANCHES_IMPOT[i].max) - TRANCHES_IMPOT[i-1].max) * TRANCHES_IMPOT[i].taux;
            }
        }
        return Math.round(ipp * parts * 100) / 100;
    }

    // Brut → net imposable (fiche de paie, avant abattement 10 %) pour un salarié.
    // On ne retire que les cotisations DÉDUCTIBLES : la CSG non déductible (2,4 %) et la CRDS (0,5 %)
    // restent dans le net imposable. Taux salariaux 2026, privé :
    //   vieillesse 6,90 % T1 + 0,40 % total ; AGIRC-ARRCO 3,15 % T1 / 8,64 % T2 ; CEG 0,86 % T1 / 1,08 % T2 ;
    //   CET 0,14 % (si > PASS) ; APEC 0,024 % (cadre, ≤ 4 PASS) ; CSG déductible 6,8 % sur 98,25 % (≤ 4 PASS).
    // Mutuelle/prévoyance : forfait net 0,5 % (part salariale déduite, part patronale réintégrée).
    // Fonctionnaire : forfait 16,5 % (pension civile 11,1 % du traitement, RAFP, CSG déductible).
    function cotisationsDeductiblesSalarie(brut, statut) {
        if (!(brut > 0)) return 0;
        if (statut === 'fonctionnaire') return brut * 0.165;
        const P = PASS_PAR_ANNEE[ANNEE_SIMULATION] || PASS_PAR_ANNEE[2026];
        const t1 = Math.min(brut, P), t2 = Math.max(0, Math.min(brut, 8 * P) - P);
        let c = t1 * (0.069 + 0.0315 + 0.0086) + brut * 0.004 + t2 * (0.0864 + 0.0108);
        if (brut > P) c += Math.min(brut, 8 * P) * 0.0014;
        if (statut === 'cadre') c += Math.min(brut, 4 * P) * 0.00024;
        c += 0.068 * (Math.min(brut, 4 * P) * 0.9825 + Math.max(0, brut - 4 * P));
        c += brut * 0.005; // mutuelle/prévoyance : part salariale déduite − part patronale réintégrée (estimation)
        return c;
    }
    const STATUTS_SALARIES = ['salarie', 'cadre', 'fonctionnaire'];

    function getTauxCharges(typeRevenu, sousType, brut) {
        if (typeRevenu === 'microEntrepreneur' && sousType) return CHARGES_PAR_TYPE.microEntrepreneur[sousType] || 0.22;
        if (brut > 0 && STATUTS_SALARIES.includes(typeRevenu)) return cotisationsDeductiblesSalarie(brut, typeRevenu) / brut;
        return CHARGES_PAR_TYPE[typeRevenu] || 0.22;
    }

    // Inverse : net imposable fiche (revenu pro) → brut. Monotone, bisection.
    function brutDepuisRevenuPro(rpn, statut) {
        if (!STATUTS_SALARIES.includes(statut)) return rpn / (1 - getTauxCharges(statut));
        let lo = rpn, hi = rpn * 2;
        for (let i = 0; i < 80; i++) { const m = (lo + hi) / 2; if (m - cotisationsDeductiblesSalarie(m, statut) < rpn) lo = m; else hi = m; }
        return (lo + hi) / 2;
    }

    function getTauxMarginal(revenuImposable, nbParts) {
        const rpp = revenuImposable / (nbParts || state.nbParts || 1);
        for (let i = TRANCHES_IMPOT.length - 1; i >= 0; i--) { if (rpp > TRANCHES_IMPOT[i].min) return TRANCHES_IMPOT[i].taux * 100; }
        return 0;
    }

    function calculerPlafondsPER(revenuProNet, plafondsReportables, typeRevenu) {
        const rep = plafondsReportables || state.perPlafondsReportables;
        const type = typeRevenu || state.typeRevenu;
        const pl = getPlafondsPER();
        const isTNS = (type === 'independant');
        let plafondN;
        if (isTNS) {
            const bp = Math.min(revenuProNet, PASS_REF * 8);
            const e1 = bp * 0.10;
            const e2 = Math.max(0, Math.min(revenuProNet, PASS_REF * 8) - PASS_REF) * 0.15;
            plafondN = Math.max(pl.TNS_MIN, Math.round(e1 + e2));
        } else {
            const ab = calculerAbattementFraisPro(revenuProNet, type);
            plafondN = Math.max(pl.SALARIE_MIN, Math.min(Math.round((revenuProNet - ab) * 0.10), pl.SALARIE_MAX));
        }
        // Ligne « plafond calculé sur les revenus N-1 » de l'avis : prime sur l'estimation
        const avis = Math.max(rep.avis||0, 0);
        const estime = !(avis > 0);
        if (!estime) plafondN = Math.round(avis);
        const ppaBrut = { n3: Math.max(rep.n3||0,0), n2: Math.max(rep.n2||0,0), n1: Math.max(rep.n1||0,0), n: plafondN };
        const totalBrut = ppaBrut.n3 + ppaBrut.n2 + ppaBrut.n1 + ppaBrut.n;
        // Versements déjà faits cette année : consomment les plafonds (même ordre d'imputation)
        const dejaVerse = Math.min(Math.max(rep.dejaVerse||0, 0), totalBrut);
        const ppa = dejaVerse > 0 ? allouerVersementPER(dejaVerse, ppaBrut).plafondsRestants : ppaBrut;
        const tr = ppa.n3 + ppa.n2 + ppa.n1;
        return { plafondN: ppa.n, plafondNBrut: plafondN, plafondsParAnnee: ppa, plafondsBruts: ppaBrut, totalDisponible: tr + ppa.n, totalBrut, totalReports: tr, dejaVerse, estime, isTNS };
    }

    function allouerVersementPER(montant, ppa) {
        const ordre = ['n','n3','n2','n1']; // BOFiP : plafond de l'année, puis reliquats du plus ancien au plus récent
        const u = {n3:0,n2:0,n1:0,n:0}, r = {n3:0,n2:0,n1:0,n:0};
        let rest = montant;
        for (const a of ordre) { if (rest <= 0) break; const d = ppa[a]||0; if (d<=0) continue; const x = Math.min(rest,d); u[a]=x; rest-=x; }
        for (const a of ordre) { r[a] = Math.max(0,(ppa[a]||0)-(u[a]||0)); }
        return { utilisation: u, perDeductible: montant-rest, perNonDeductible: rest, plafondsRestants: r };
    }

    function calculerPlafondsAnneeProchaine(r) { return { n3: r.n2||0, n2: r.n1||0, n1: r.n||0 }; }

    function calculerVersementOptimalPourChangerTranche(revenuImposable, plafondsReportables, nbParts, typeRevenu, revenuProNet) {
        const rep = plafondsReportables || state.perPlafondsReportables;
        const parts = nbParts || state.nbParts || 1;
        const rpp = revenuImposable / parts;
        // Le plafond se calcule sur le revenu pro (avant abattement), pas sur le revenu imposable
        const { plafondsParAnnee: ppa, totalDisponible: td } = calculerPlafondsPER(revenuProNet || revenuImposable, rep, typeRevenu);
        let ti = 0;
        for (let i = 0; i < TRANCHES_IMPOT.length; i++) { if (rpp > TRANCHES_IMPOT[i].min) ti = i; }
        if (ti <= 1) {
            const pr = {...ppa};
            return { versementOptimal:0, nouvelleTMI: ti===0?0:11, ancienneTMI: ti===0?0:11, allocationParAnnee:{n3:0,n2:0,n1:0,n:0}, totalPlafondDisponible:td, economieImpot:0, peutChangerTranche:false, plafondsRestants:pr, plafondsAnneeProchaine: calculerPlafondsAnneeProchaine(pr), message: ti===0?"Tranche 0%.":"Tranche 11%." };
        }
        const tc = TRANCHES_IMPOT[ti];
        const aTMI = tc.taux * 100;
        const mtn = Math.ceil(Math.max(0, rpp - tc.min) * parts);
        const vo = Math.min(mtn, td);
        const { utilisation:u, perDeductible:pd, plafondsRestants:pr } = allouerVersementPER(vo, ppa);
        const nri = revenuImposable - pd;
        const nTMI = getTauxMarginal(nri, parts);
        const eco = calculerImpot(revenuImposable, parts) - calculerImpot(nri, parts);
        const pct2 = vo >= mtn;
        return { versementOptimal: Math.round(vo), nouvelleTMI: nTMI, ancienneTMI: aTMI, allocationParAnnee: u, totalPlafondDisponible: td, economieImpot: Math.round(eco), peutChangerTranche: pct2, plafondsRestants: pr, plafondsAnneeProchaine: calculerPlafondsAnneeProchaine(pr), message: pct2 ? `TMI ${aTMI}% \u2192 ${nTMI}%` : `Plafond insuffisant (${Math.round(td).toLocaleString('fr-FR')} \u20AC)` };
    }

    function estimerFiscaliteSortiePER(tv, pv, tmiS) {
        const ir = tv*(tmiS/100), pfu = pv*0.314, // PFU 31,4 % (LFSS 2026 : PS 18,6 %)
        tot = ir+pfu, mt = tv+pv;
        return { irSurCapital: Math.round(ir), pfuSurPlusValues: Math.round(pfu), totalFiscaliteSortie: Math.round(tot), tauxEffectifSortie: mt>0?Math.round(tot/mt*1000)/10:0,
            avertissement: tmiS >= 30 ? "\u26A0\uFE0F TMI sortie \u2265 30% : l'avantage PER est surtout un diff\u00E9r\u00E9 d'imp\u00F4t. L'int\u00E9r\u00EAt d\u00E9pend du rendement entre-temps." : "\u2705 TMI plus basse \u00E0 la retraite : le PER g\u00E9n\u00E8re un gain fiscal net en plus de l'effet de tr\u00E9sorerie." };
    }

    function calculerSimulationFiscale(params) {
        if (!params) params = {};
        state.revenuBrut = params.revenuBrut || state.revenuBrut;
        state.typeRevenu = params.typeRevenu || state.typeRevenu;
        state.tauxCharges = params.tauxCharges || getTauxCharges(state.typeRevenu, params.sousType, state.revenuBrut);
        state.perPourcentage = params.perPourcentage !== undefined ? params.perPourcentage : state.perPourcentage;
        state.nbParts = params.nbParts || state.nbParts || 1;
        if (params.plafondsReportables) state.perPlafondsReportables = { n1:params.plafondsReportables.n1||0, n2:params.plafondsReportables.n2||0, n3:params.plafondsReportables.n3||0, avis:params.plafondsReportables.avis||0, dejaVerse:params.plafondsReportables.dejaVerse||0 };
        const rnc = state.revenuBrut * (1 - state.tauxCharges);
        const ab = calculerAbattementFraisPro(rnc, state.typeRevenu);
        const nisp = rnc - ab;
        const { plafondN, plafondsParAnnee:ppa, totalDisponible:td } = calculerPlafondsPER(rnc, state.perPlafondsReportables, state.typeRevenu);
        const pv = state.revenuBrut * state.perPourcentage;
        const { utilisation:u, perDeductible:pd, perNonDeductible:pnd, plafondsRestants:pr } = allouerVersementPER(pv, ppa);
        const niap = nisp - pd;
        const isp = calculerImpot(nisp), iap = calculerImpot(niap), gf = isp - iap;
        const ndsp = nisp - isp, ndap = niap - iap, pg = ndap + pv;
        Object.assign(state.resultats, { netImposableSansPER:nisp, netImposableAvecPER:niap, perVersement:pv, perDeductible:pd, perNonDeductible:pnd, impotSansPER:isp, impotAvecPER:iap, gainFiscal:gf, netDispoSansPER:ndsp, netDispoAvecPER:ndap, patrimoineGlobal:pg, tauxMoyenSansPER:nisp>0?(isp/nisp)*100:0, tauxMoyenAvecPER:niap>0?(iap/niap)*100:0, plafondPERActuel:plafondN, plafondPERTotalDispo:td, perUtilisationParAnnee:u, perPlafondsRestants:pr, abattementFraisPro:ab });
        return state.resultats;
    }

    function calculerBudget(p) { if(!p)p={}; if(p.loyer)state.budget.loyer=p.loyer; if(p.quotidien)state.budget.quotidien=p.quotidien; if(p.extra)state.budget.extra=p.extra; if(p.investAuto)state.budget.investAuto=p.investAuto; const dt=Object.values(state.budget).reduce((a,b)=>a+b,0); const rm=state.resultats.netDispoAvecPER/12; const et=rm-dt; const te=rm>0?(et/rm)*100:0; Object.assign(state.resultats,{depensesTotales:dt,epargneTotale:et,tauxEpargne:te,montantDispo:et>0?et:0}); return{depensesTotales:dt,epargneTotale:et,tauxEpargne:te}; }
    function calculerAllocation(p) { if(!p)p={}; if(p.etf)state.allocation.etf=p.etf; if(p.assuranceVie)state.allocation.assuranceVie=p.assuranceVie; if(p.scpi)state.allocation.scpi=p.scpi; if(p.crypto)state.allocation.crypto=p.crypto; if(p.autres)state.allocation.autres=p.autres; const t=Object.values(state.allocation).reduce((a,b)=>a+b,0); if(t!==1)Object.keys(state.allocation).forEach(k=>{state.allocation[k]=state.allocation[k]/t;}); const al={}; Object.keys(state.allocation).forEach(k=>{al[k]=state.resultats.montantDispo*state.allocation[k];}); state.resultats.allocations=al; return al; }
    function simulerPatrimoine(p) { if(!p)p={}; calculerSimulationFiscale(p); calculerBudget(p.budget); calculerAllocation(p.allocation); if(p.sauvegarder)sauvegarderResultats(); return state.resultats; }

    function sauvegarderResultats() { try { localStorage.setItem('tradepulse_simulation',JSON.stringify({parametres:{revenuBrut:state.revenuBrut,typeRevenu:state.typeRevenu,tauxCharges:state.tauxCharges,perPourcentage:state.perPourcentage,nbParts:state.nbParts,budget:state.budget,allocation:state.allocation,perPlafondsReportables:state.perPlafondsReportables},resultats:state.resultats,anneeSimulation:ANNEE_SIMULATION,timestamp:Date.now()})); return true; } catch(e){return false;} }
    function chargerResultats() { try { const s=localStorage.getItem('tradepulse_simulation'); if(!s)return null; const p=JSON.parse(s); state.revenuBrut=p.parametres.revenuBrut; state.typeRevenu=p.parametres.typeRevenu||'salarie'; state.tauxCharges=p.parametres.tauxCharges; state.perPourcentage=p.parametres.perPourcentage; state.nbParts=p.parametres.nbParts||1; state.budget=p.parametres.budget; state.allocation=p.parametres.allocation; state.perPlafondsReportables=p.parametres.perPlafondsReportables||{...CONFIG_DEFAUT.perPlafondsReportables}; state.resultats=p.resultats; if(p.anneeSimulation)setAnnee(p.anneeSimulation); return p; } catch(e){return null;} }
    function resetState() { state.typeRevenu=CONFIG_DEFAUT.typeRevenu; state.tauxCharges=CONFIG_DEFAUT.taux_charges; state.perPourcentage=CONFIG_DEFAUT.per_pourcentage; state.nbParts=CONFIG_DEFAUT.nbParts; state.budget={...CONFIG_DEFAUT.budget}; state.allocation={...CONFIG_DEFAUT.allocation}; state.perPlafondsReportables={...CONFIG_DEFAUT.perPlafondsReportables}; }

    function exporterDataGraphique() { return { fiscal:{labels:['Sans PER','Avec PER'],datasets:[{label:'Imp\u00F4t',data:[state.resultats.impotSansPER,state.resultats.impotAvecPER],backgroundColor:'rgba(255,99,132,0.7)'},{label:'Net',data:[state.resultats.netDispoSansPER,state.resultats.netDispoAvecPER],backgroundColor:'rgba(75,192,192,0.7)'},{label:'PER',data:[0,state.resultats.perVersement],backgroundColor:'rgba(153,102,255,0.7)'}]}, budget:{labels:['Loyer','Quotidien','Extra','Invest','\u00C9pargne'],data:[state.budget.loyer,state.budget.quotidien,state.budget.extra,state.budget.investAuto,state.resultats.epargneTotale]}, allocation:{labels:Object.keys(state.allocation).map(k=>k[0].toUpperCase()+k.slice(1)),data:Object.values(state.resultats.allocations)} }; }

    function getConstantesPER() { const p=getPlafondsPER(); return { PASS_REF, ANNEE_SIMULATION, PLAFOND_PER_MIN:p.SALARIE_MIN, PLAFOND_PER_MAX:p.SALARIE_MAX, PLAFOND_TNS_MAX:p.TNS_MAX, ABATTEMENT_FRAIS_PRO }; }
    function getTranchesImpot() { return [...TRANCHES_IMPOT]; }

    return {
        calculerSimulationFiscale, calculerBudget, calculerAllocation, simulerPatrimoine,
        calculerImpot, calculerPlafondsPER, allouerVersementPER,
        calculerVersementOptimalPourChangerTranche, calculerPlafondsAnneeProchaine,
        estimerFiscaliteSortiePER, calculerAbattementFraisPro,
        getTauxMarginal, getTauxCharges, brutDepuisRevenuPro, getConstantesPER, getTranchesImpot, setBareme, getBareme,
        getState: () => ({...state}), setAnnee, resetState,
        sauvegarderResultats, chargerResultats, exporterDataGraphique
    };
})();

// ============================================================================
// UI \u2014 v5.1 P\u00E9dagogique (fix PASS_PAR_ANNEE scope)
// ============================================================================
function formatMontant(n) { return Math.round(n).toLocaleString('fr-FR'); }
function formatPct(n) { return Math.round(n) + ' %'; }

// Barème progressif : revenu dans chaque tranche, impôt par tranche, versement pour sortir de la TMI
function buildBaremeHTML(revenuImposable, nbParts, plafondDispo, ANNEE) {
    const T = PatrimoineSimulator.getTranchesImpot();
    const parts = nbParts || 1, rpp = revenuImposable / parts;
    let rows = '', tmiIdx = 0;
    T.forEach((t, i) => {
        const dans = Math.max(0, Math.min(rpp, t.max) - t.min) * parts;
        const imp = dans * t.taux;
        const actif = rpp > t.min;
        if (actif) tmiIdx = i;
        const borne = t.max === Infinity ? 'au-del\u00E0 de ' + formatMontant(t.min * parts) + ' \u20AC' : formatMontant(t.min * parts) + ' \u2192 ' + formatMontant(t.max * parts) + ' \u20AC';
        rows += '<tr class="border-t border-slate-700/60 ' + (actif ? '' : 'opacity-40') + '" data-idx="' + i + '"><td class="py-2 pr-2 font-bold">' + Math.round(t.taux * 100) + ' %</td><td class="py-2 px-2 text-slate-300">' + borne + '</td><td class="py-2 px-2 text-right">' + (dans ? formatMontant(dans) + ' \u20AC' : '\u2014') + '</td><td class="py-2 pl-2 text-right">' + (imp ? formatMontant(imp) + ' \u20AC' : '\u2014') + '</td></tr>';
    });
    rows = rows.replace('data-idx="' + tmiIdx + '"', 'data-idx="' + tmiIdx + '" style="background:rgba(251,146,60,.12)"');
    let sortie = '';
    if (tmiIdx >= 2) {
        const t = T[tmiIdx], tauxBas = Math.round(T[tmiIdx - 1].taux * 100);
        const aVerser = Math.ceil((rpp - t.min) * parts);
        const ok = aVerser <= plafondDispo;
        sortie = '<div class="mt-3 rounded-lg px-4 py-3 ' + (ok ? 'bg-emerald-900/20 border border-emerald-700/40' : 'bg-amber-900/20 border border-amber-700/40') + '"><p class="text-sm font-bold ' + (ok ? 'text-emerald-300' : 'text-amber-300') + '">Pour ne plus payer de ' + Math.round(t.taux * 100) + ' % : versez ' + formatMontant(aVerser) + ' \u20AC sur le PER</p><p class="text-xs text-slate-300 mt-1">C\'est la part de votre revenu au-dessus de ' + formatMontant(t.min * parts) + ' \u20AC. \u00C9conomie : ' + formatMontant(aVerser * t.taux) + ' \u20AC (' + Math.round(t.taux * 100) + ' % de chaque euro). Au-del\u00E0, chaque euro vers\u00E9 n\'\u00E9conomise plus que ' + tauxBas + ' %.' + (ok ? ' Tient dans votre plafond restant (' + formatMontant(plafondDispo) + ' \u20AC).' : ' \u26A0 D\u00E9passe votre plafond restant (' + formatMontant(plafondDispo) + ' \u20AC).') + '</p></div>';
    }
    return '<div class="bg-slate-900/80 border border-slate-700 rounded-2xl p-5"><h3 class="text-base font-bold text-white mb-1 flex items-center gap-2">\uD83E\uDE9C Bar\u00E8me progressif : o\u00F9 vous vous situez</h3><p class="text-xs text-slate-500 mb-3">Revenu net imposable ' + formatMontant(revenuImposable) + ' \u20AC' + (parts > 1 ? ' (' + parts + ' parts, bornes multipli\u00E9es)' : '') + '. Chaque tranche n\'est tax\u00E9e qu\'\u00E0 son propre taux.</p><div class="overflow-x-auto"><table class="min-w-full text-sm text-slate-200"><thead><tr class="text-[11px] text-slate-400"><th class="text-left pr-2">Taux</th><th class="text-left px-2">Tranche</th><th class="text-right px-2">Votre revenu dedans</th><th class="text-right pl-2">Imp\u00F4t</th></tr></thead><tbody>' + rows + '</tbody></table></div>' + sortie + (function () { const b = PatrimoineSimulator.getBareme(); return '<p class="text-[11px] ' + (b.projet ? 'text-amber-300/80' : 'text-slate-500') + ' mt-2">Bar\u00E8me ' + b.label + '.' + (b.projet ? ' Les seuils d\u00E9finitifs peuvent encore bouger lors du vote.' : ' Vos revenus ' + ANNEE + ' seront tax\u00E9s au bar\u00E8me de la loi de finances ' + (ANNEE + 1) + ' (projet : +2,1 %) : choisissez-le dans \u00AB Bar\u00E8me de l\'imp\u00F4t \u00BB.') + '</p>'; })() + '</div>';
}

// Reste à payer (impôt − déjà prélevé) selon le versement PER supplémentaire
function calculerResteAPayer(ctx, versement) {
    const v = Math.max(0, Math.min(versement, ctx.plafond));
    const sc = runScenarioPER({ revenuBrut: ctx.brut, statut: ctx.statut, nbParts: ctx.nbParts, plafondsReportables: ctx.plafondsReportables, perVersement: v });
    return { verse: v, impot: sc.impotAvecPER, reste: sc.impotAvecPER - ctx.pas, eco: ctx.impot0 - sc.impotAvecPER, tmi: sc.tmiApres, plafonne: versement > ctx.plafond };
}

function buildResteAPayerHTML(ctx, versementSortieTMI) {
    const pts = new Set([0, ctx.plafond]);
    if (versementSortieTMI > 0 && versementSortieTMI < ctx.plafond) pts.add(versementSortieTMI);
    for (let x = 1000; x < ctx.plafond; x += 1000) pts.add(x);
    const f = r => (r.reste > 0 ? '<span class="text-amber-300">' + formatMontant(r.reste) + ' \u20AC \u00E0 payer</span>' : '<span class="text-emerald-400">' + formatMontant(-r.reste) + ' \u20AC rembours\u00E9s</span>');
    const rows = [...pts].sort((a, b) => a - b).map(v => {
        const r = calculerResteAPayer(ctx, v);
        const tag = v === 0 ? 'sans versement' : v === ctx.plafond ? 'plafond complet' : v === versementSortieTMI ? 'sortie de la tranche' : '';
        return '<tr class="border-t border-slate-700/60' + (tag && v ? ' bg-emerald-900/10' : '') + '"><td class="py-1.5 pr-2">' + formatMontant(v) + ' \u20AC' + (tag ? ' <span class="text-[10px] text-slate-500">' + tag + '</span>' : '') + '</td><td class="py-1.5 px-2 text-right">' + formatMontant(r.impot) + ' \u20AC</td><td class="py-1.5 px-2 text-right text-emerald-400">' + (r.eco ? '\u2212' + formatMontant(r.eco) + ' \u20AC' : '\u2014') + '</td><td class="py-1.5 pl-2 text-right font-semibold">' + f(r) + '</td></tr>';
    }).join('');
    return '<div class="bg-slate-900/80 border border-slate-700 rounded-2xl p-5"><h3 class="text-base font-bold text-white mb-1 flex items-center gap-2">\uD83D\uDCB6 Reste \u00E0 payer selon votre versement PER</h3><p class="text-xs text-slate-500 mb-3">D\u00E9j\u00E0 pr\u00E9lev\u00E9 \u00E0 la source : ' + formatMontant(ctx.pas) + ' \u20AC \u2022 plafond d\u00E9ductible restant : ' + formatMontant(ctx.plafond) + ' \u20AC</p>'
        + '<div class="flex flex-wrap items-center gap-2 mb-3 text-sm"><label for="per-test-versement" class="text-slate-300">Tester un versement :</label><input id="per-test-versement" type="number" min="0" step="100" placeholder="Ex : 3000" class="w-32 rounded bg-slate-800/70 border border-slate-600 px-2 py-1 text-white" oninput="majTestVersementPER(this.value)"><span id="per-test-resultat" class="text-slate-300"></span></div>'
        + '<div class="overflow-x-auto"><table class="min-w-full text-sm text-slate-200"><thead><tr class="text-[11px] text-slate-400"><th class="text-left pr-2">Versement en plus</th><th class="text-right px-2">Imp\u00F4t de l\'ann\u00E9e</th><th class="text-right px-2">\u00C9conomie</th><th class="text-right pl-2">Solde \u00E0 l\'\u00E9t\u00E9 prochain</th></tr></thead><tbody>' + rows + '</tbody></table></div>'
        + '<p class="text-[11px] text-slate-500 mt-2">Au-del\u00E0 du plafond, un versement n\'est plus d\u00E9ductible : il ne r\u00E9duit plus l\'imp\u00F4t.</p></div>';
}

function majTestVersementPER(val) {
    const ctx = window._perResteCtx, out = document.getElementById('per-test-resultat');
    if (!ctx || !out) return;
    const v = num(val);
    if (!v) { out.innerHTML = ''; return; }
    const r = calculerResteAPayer(ctx, v);
    out.innerHTML = '\u2192 imp\u00F4t <strong class="text-white">' + formatMontant(r.impot) + ' \u20AC</strong>, \u00E9conomie <strong class="text-emerald-400">' + formatMontant(r.eco) + ' \u20AC</strong>, '
        + (r.reste > 0 ? 'reste \u00E0 payer <strong class="text-amber-300">' + formatMontant(r.reste) + ' \u20AC</strong>' : 'remboursement <strong class="text-emerald-400">' + formatMontant(-r.reste) + ' \u20AC</strong>')
        + (r.plafonne ? ' <span class="text-amber-400">(seuls ' + formatMontant(ctx.plafond) + ' \u20AC d\u00E9ductibles)</span>' : '');
}
window.majTestVersementPER = majTestVersementPER;

function majMonVersementPER(val) {
    const ctx = window._perResteCtx;
    const set = (id, h) => { const e = document.getElementById(id); if (e) e.innerHTML = h; };
    if (!ctx) return;
    const v = num(val);
    if (!v) { ['mv-impot','mv-eco','mv-tmi'].forEach(id => set(id, '\u2014')); set('mv-reste', ctx.pas > 0 ? 'Saisissez un montant' : ''); return; }
    const r = calculerResteAPayer(ctx, v);
    set('mv-impot', formatMontant(r.impot) + ' \u20AC');
    set('mv-eco', formatMontant(r.eco) + ' \u20AC');
    set('mv-tmi', formatPct(r.tmi));
    const reste = ctx.pas > 0 ? (r.reste > 0 ? '<span class="text-amber-300 font-semibold">Reste \u00E0 payer : ' + formatMontant(r.reste) + ' \u20AC</span>' : '<span class="text-emerald-400 font-semibold">Remboursement : ' + formatMontant(-r.reste) + ' \u20AC</span>') : '';
    set('mv-reste', reste + (r.plafonne ? ' <span class="text-amber-400">\u2022 seuls ' + formatMontant(ctx.plafond) + ' \u20AC d\u00E9ductibles</span>' : ''));
    const t = document.getElementById('per-test-versement'); if (t && t.value !== String(val)) { t.value = val; majTestVersementPER(val); }
}
window.majMonVersementPER = majMonVersementPER;

function buildEcartPASHTML(impot, pas, avecPERdeja) {
    const ecart = impot - pas;
    const aPayer = ecart > 0;
    const couleur = Math.abs(ecart) < 50 ? 'text-slate-300' : aPayer ? 'text-amber-300' : 'text-emerald-400';
    const texte = Math.abs(ecart) < 50 ? 'Votre pr\u00E9l\u00E8vement est quasiment juste.' : aPayer ? 'Reste \u00E0 payer \u00E0 l\'\u00E9t\u00E9 prochain (r\u00E9gularisation)' : 'Remboursement attendu \u00E0 l\'\u00E9t\u00E9 prochain';
    return '<div class="bg-slate-900/80 border border-slate-700 rounded-2xl p-5"><h3 class="text-base font-bold text-white mb-3 flex items-center gap-2">\uD83E\uDDFE Imp\u00F4t r\u00E9el vs pr\u00E9l\u00E8vement \u00E0 la source</h3><div class="grid grid-cols-3 gap-3 text-center"><div class="bg-slate-800/50 rounded-lg p-3"><p class="text-[11px] text-slate-400">Imp\u00F4t calcul\u00E9 (bar\u00E8me)' + (avecPERdeja ? ' apr\u00E8s PER d\u00E9j\u00E0 vers\u00E9' : ' sans PER') + '</p><p class="text-lg font-bold text-white">' + formatMontant(impot) + ' \u20AC</p></div><div class="bg-slate-800/50 rounded-lg p-3"><p class="text-[11px] text-slate-400">Pr\u00E9lev\u00E9 \u00E0 la source</p><p class="text-lg font-bold text-white">' + formatMontant(pas) + ' \u20AC</p></div><div class="bg-slate-800/50 rounded-lg p-3"><p class="text-[11px] text-slate-400">\u00C9cart</p><p class="text-lg font-bold ' + couleur + '">' + (ecart > 0 ? '+' : '') + formatMontant(ecart) + ' \u20AC</p></div></div><p class="text-xs ' + couleur + ' mt-3">' + texte + '</p><p class="text-[11px] text-slate-500 mt-1">Salaire seul : hors autres revenus du foyer, r\u00E9ductions et cr\u00E9dits d\'imp\u00F4t.</p></div>';
}

function buildBreakdownHTML(brut, tauxCharges, revenuProNet, abattement, revenuImposable, isTNS, statutLabel, nbParts, tmiAvant, impotAvant, revenuMode) {
    const chargesAmt = brut - revenuProNet;
    const chargePct = Math.round(tauxCharges * 100);
    const parPartInfo = nbParts > 1 ? '\u00F7 ' + nbParts + ' parts = ' + formatMontant(Math.round(revenuImposable/nbParts)) + ' \u20AC/part \u2192 ' : '\u2192 ';
    let h = '';
    h += '<div class="flex items-center justify-between bg-slate-800/50 rounded-lg px-4 py-3"><div class="flex items-center gap-3"><span class="text-xs font-bold bg-blue-900/50 text-blue-400 rounded-full w-6 h-6 flex items-center justify-center">1</span><div><p class="text-sm font-semibold text-white">Salaire brut annuel' + (revenuMode && revenuMode !== 'brut' ? ' <span class="text-[11px] font-normal text-amber-300">(reconstitu\u00E9, indicatif)</span>' : '') + '</p><p class="text-[11px] text-slate-500">Ce que votre employeur verse au total</p></div></div><span class="text-base font-bold text-white">' + formatMontant(brut) + ' \u20AC</span></div>';
    h += '<div class="flex items-center gap-3 pl-6"><div class="w-0.5 h-4 bg-red-500/30 ml-2.5"></div><span class="text-xs text-red-400">\u2212 ' + (isTNS ? chargePct + '% charges sociales' : (tauxCharges * 100).toFixed(1).replace('.', ',') + ' % cotisations d\u00E9ductibles') + ' (' + statutLabel + ')</span><span class="text-xs text-red-400 font-medium ml-auto">\u2212' + formatMontant(chargesAmt) + ' \u20AC</span></div>';
    h += '<div class="flex items-center justify-between bg-slate-800/50 rounded-lg px-4 py-3"><div class="flex items-center gap-3"><span class="text-xs font-bold bg-blue-900/50 text-blue-400 rounded-full w-6 h-6 flex items-center justify-center">2</span><div><p class="text-sm font-semibold text-white">' + (isTNS ? 'Revenu net de charges' : 'Net imposable (fiche de paie)') + '</p><p class="text-[11px] text-slate-500">' + (revenuMode === 'fiche' ? 'Cumul annuel saisi' : isTNS ? 'B\u00E9n\u00E9fice apr\u00E8s cotisations' : (revenuMode === 'brut' ? 'Estim\u00E9 : net vers\u00E9 + CSG/CRDS non d\u00E9ductible. Le cumul de votre fiche de d\u00E9cembre est plus pr\u00E9cis.' : 'Reconstitu\u00E9 depuis votre saisie')) + '</p></div></div><span class="text-base font-bold text-white">' + formatMontant(revenuProNet) + ' \u20AC</span></div>';
    if (abattement > 0) {
        h += '<div class="flex items-center gap-3 pl-6"><div class="w-0.5 h-4 bg-orange-500/30 ml-2.5"></div><span class="text-xs text-orange-400">\u2212 10% abattement frais professionnels (max ' + formatMontant(PatrimoineSimulator.getConstantesPER().ABATTEMENT_FRAIS_PRO.plafond) + ' \u20AC)</span><span class="text-xs text-orange-400 font-medium ml-auto">\u2212' + formatMontant(abattement) + ' \u20AC</span></div>';
    } else if (isTNS) {
        h += '<div class="flex items-center gap-3 pl-6"><div class="w-0.5 h-4 bg-slate-600 ml-2.5"></div><span class="text-xs text-slate-400">Pas d\'abattement 10% pour les TNS (charges r\u00E9elles d\u00E9duites)</span></div>';
    }
    h += '<div class="flex items-center justify-between bg-blue-900/20 border border-blue-700/30 rounded-lg px-4 py-3"><div class="flex items-center gap-3"><span class="text-xs font-bold bg-blue-500/20 text-blue-400 rounded-full w-6 h-6 flex items-center justify-center">3</span><div><p class="text-sm font-semibold text-blue-300">Revenu net imposable</p><p class="text-[11px] text-slate-400">Base de calcul de l\'imp\u00F4t ET du plafond PER</p></div></div><span class="text-lg font-bold text-blue-300">' + formatMontant(revenuImposable) + ' \u20AC</span></div>';
    h += '<div class="flex items-center gap-3 pl-6"><div class="w-0.5 h-4 bg-slate-600 ml-2.5"></div><span class="text-xs text-slate-400">' + parPartInfo + 'tranche \u00E0 <strong class="' + (tmiAvant >= 30 ? 'text-orange-400' : 'text-white') + '">' + tmiAvant + '%</strong> (TMI)</span></div>';
    h += '<div class="flex items-center justify-between bg-red-900/10 border border-red-700/20 rounded-lg px-4 py-3"><div class="flex items-center gap-3"><span class="text-xs font-bold bg-red-900/40 text-red-400 rounded-full w-6 h-6 flex items-center justify-center">4</span><div><p class="text-sm font-semibold text-red-300">Imp\u00F4t sur le revenu (sans PER)</p><p class="text-[11px] text-slate-400">Bar\u00E8me progressif' + (nbParts > 1 ? ' \u00D7 ' + nbParts + ' parts' : '') + '</p></div></div><span class="text-lg font-bold text-red-400">' + formatMontant(impotAvant) + ' \u20AC</span></div>';
    return '<div class="bg-slate-900/80 border border-slate-700 rounded-2xl p-5"><h3 class="text-base font-bold text-white mb-4 flex items-center gap-2">\uD83E\uDDEE Comment votre brut devient imposable</h3><div class="space-y-1">' + h + '</div></div>';
}

function buildPlafondHTML(plafondN, plafondTheorique, revenuImposable, plafondsReportables, totalDisponible, totalReports, isTNS, constantes, info) {
    info = info || {};
    const plancher = constantes.PLAFOND_PER_MIN;
    const usePlancher = plafondTheorique < plancher;
    const ANNEE = constantes.ANNEE_SIMULATION;
    const depuisAvis = info.estime === false;
    let regle = depuisAvis
        ? '<div class="bg-slate-800/40 rounded-lg p-4"><p class="text-sm text-white font-medium mb-1">Plafond ' + ANNEE + ' : <span class="text-emerald-400">repris de votre avis d\'imp\u00F4t</span></p><p class="text-xs text-slate-300">Ligne \u00AB plafond calcul\u00E9 sur les revenus de ' + (ANNEE-1) + ' \u00BB = <strong class="text-white">' + formatMontant(info.plafondNBrut) + ' \u20AC</strong> \u2014 aucun recalcul depuis le salaire saisi.</p></div>'
        : null;
    if (!regle) { regle = '<div class="bg-slate-800/40 rounded-lg p-4"><p class="text-sm text-white font-medium mb-2">R\u00E8gle l\u00E9gale : <span class="text-emerald-400">10% de votre revenu imposable</span></p><p class="text-xs text-slate-300">10% \u00D7 ' + formatMontant(revenuImposable) + ' \u20AC = <strong class="text-white">' + formatMontant(plafondTheorique) + ' \u20AC</strong>' + (isTNS ? '<span class="text-blue-400 ml-1">(+ 15% entre 1 et 8 PASS pour les TNS)</span>' : '') + '</p>';
    if (usePlancher) regle += '<div class="mt-2 bg-emerald-900/20 border border-emerald-700/30 rounded-lg px-3 py-2"><p class="text-xs text-emerald-300">\u2705 Bonne nouvelle : le <strong>plancher l\u00E9gal de ' + formatMontant(plancher) + ' \u20AC</strong> s\'applique (sup\u00E9rieur \u00E0 vos 10%).</p></div>';
    regle += '<p class="text-[11px] text-amber-300/90 mt-2">\u26A0 Estimation : le vrai plafond ' + ANNEE + ' est calcul\u00E9 sur vos revenus ' + (ANNEE-1) + ' (bornes PASS ' + (ANNEE-1) + ' : ' + formatMontant(constantes.PLAFOND_PER_MIN) + ' \u2013 ' + formatMontant(constantes.PLAFOND_PER_MAX) + ' \u20AC). Saisissez la ligne de votre avis dans les param\u00E8tres avanc\u00E9s pour un chiffre exact.</p>';
    regle += '</div>'; }
    if (info.dejaVerse > 0) regle += '<div class="bg-slate-800/40 rounded-lg px-4 py-3 flex justify-between items-center"><span class="text-xs text-slate-300">D\u00E9j\u00E0 vers\u00E9 en ' + ANNEE + ' (d\u00E9duit des plafonds et de votre revenu imposable)</span><span class="text-sm font-bold text-red-300">\u2212' + formatMontant(info.dejaVerse) + ' \u20AC</span></div>';
    let rep = '';
    if (totalReports > 0) {
        let lig = '';
        if (plafondsReportables.n3 > 0) lig += '<div class="flex items-center justify-between bg-amber-900/15 border border-amber-700/30 rounded-lg px-3 py-2"><div class="flex items-center gap-2"><span class="text-amber-400 text-sm">\uD83D\uDEA8</span><div><p class="text-sm font-medium text-amber-300">N-3 : ' + formatMontant(plafondsReportables.n3) + ' \u20AC</p><p class="text-[11px] text-amber-400/80">Expire le 31 d\u00E9cembre ' + ANNEE + ' \u2014 ne sert qu\'une fois le plafond ' + ANNEE + ' consomm\u00E9</p></div></div><span class="text-xs bg-amber-900/40 text-amber-300 px-2 py-1 rounded font-bold">URGENT</span></div>';
        if (plafondsReportables.n2 > 0) lig += '<div class="flex items-center justify-between bg-slate-800/60 rounded-lg px-3 py-2"><div><p class="text-sm text-white">N-2 : ' + formatMontant(plafondsReportables.n2) + ' \u20AC</p><p class="text-[11px] text-slate-500">P\u00E9rime l\'an prochain</p></div></div>';
        if (plafondsReportables.n1 > 0) lig += '<div class="flex items-center justify-between bg-slate-800/60 rounded-lg px-3 py-2"><p class="text-sm text-white">N-1 : ' + formatMontant(plafondsReportables.n1) + ' \u20AC</p></div>';
        lig = '<div class="flex items-center justify-between bg-emerald-900/10 border border-emerald-700/30 rounded-lg px-3 py-2"><div><p class="text-sm text-emerald-300">Ann\u00E9e ' + ANNEE + ' : ' + formatMontant(plafondN) + ' \u20AC</p><p class="text-[11px] text-slate-500">Plafond de l\'ann\u00E9e \u2014 consomm\u00E9 en premier</p></div></div>' + lig;
        rep = '<div class="bg-slate-800/40 rounded-lg p-4"><p class="text-sm text-white font-medium mb-3">Vos plafonds cumul\u00E9s</p><div class="space-y-2">' + lig + '</div><div class="mt-3 pt-3 border-t border-slate-700/50 flex justify-between items-center"><span class="text-sm text-slate-400">Plafond total disponible</span><span class="text-xl font-black text-emerald-400">' + formatMontant(totalDisponible) + ' \u20AC</span></div>';
        rep += '<div class="mt-3 bg-blue-900/15 border border-blue-700/30 rounded-lg px-3 py-2.5"><p class="text-xs text-blue-300 leading-relaxed">\uD83D\uDCA1 <strong>Comment \u00E7a marche ?</strong> Chaque ann\u00E9e, vous avez un plafond PER. Non utilis\u00E9, il est report\u00E9 : <strong>3 ans</strong> pour les plafonds 2023 \u00E0 2025, <strong>5 ans</strong> \u00E0 partir du plafond 2026 (loi de finances 2026 : le plafond 2026 reste utilisable jusqu\u2019en 2031). Au-del\u00E0, il est perdu. Vos versements s\'imputent d\'abord sur le <strong>plafond de l\'ann\u00E9e</strong>, puis sur les reliquats <strong>du plus ancien au plus r\u00E9cent</strong>.' + (plafondsReportables.n3 > 0 ? '<span class="block mt-1 text-amber-300">\u26A0 Vos ' + formatMontant(plafondsReportables.n3) + ' \u20AC de N-3 : derni\u00E8re ann\u00E9e \u2014 il faut verser au moins ' + formatMontant(plafondN + plafondsReportables.n3) + ' \u20AC pour les utiliser.</span>' : '') + '</p></div></div>';
    } else {
        rep = '<div class="bg-slate-800/40 rounded-lg p-4"><p class="text-sm text-slate-300">Pas de report \u2014 plafond ' + ANNEE + ' : <strong class="text-emerald-400">' + formatMontant(plafondN) + ' \u20AC</strong></p><p class="text-xs text-slate-500 mt-1">V\u00E9rifiez votre avis d\'imp\u00F4t pour d\'\u00E9ventuels plafonds ant\u00E9rieurs.</p></div>';
    }
    return '<div class="bg-slate-900/80 border border-slate-700 rounded-2xl p-5"><h3 class="text-base font-bold text-white mb-4 flex items-center gap-2">\uD83D\uDCD0 Combien pouvez-vous verser sur le PER ?</h3><div class="space-y-3">' + regle + rep + '</div></div>';
}

function buildPlanVersementHTML(repMax, plRep, plN, tmiAvant, vMax, ecoMax, ANNEE, revenuImposable, nbParts) {
    let cumul = 0;
    const steps = [];
    if (repMax.n > 0) steps.push({label:'Ann\u00E9e '+ANNEE,amount:repMax.n,current:true,note:'plafond en cours'});
    if (repMax.n3 > 0) steps.push({label:'N-3',amount:repMax.n3,urgent:true,note:'p\u00E9rime fin '+ANNEE+' !'});
    if (repMax.n2 > 0) steps.push({label:'N-2',amount:repMax.n2,note:'p\u00E9rime l\'an prochain'});
    if (repMax.n1 > 0) steps.push({label:'N-1',amount:repMax.n1});
    if (!steps.length) return '';
    let rows = '';
    steps.forEach((s,i) => {
        const bg = s.urgent ? 'bg-amber-900/15 border border-amber-700/30' : s.current ? 'bg-emerald-900/10 border border-emerald-700/30' : 'bg-slate-800/40';
        const numBg = s.urgent ? 'bg-amber-900/40 text-amber-400' : s.current ? 'bg-emerald-900/40 text-emerald-400' : 'bg-slate-700/50 text-slate-400';
        const amtColor = s.urgent ? 'text-amber-300' : s.current ? 'text-emerald-300' : 'text-white';
        const noteBg = s.urgent ? 'bg-amber-900/30 text-amber-400 font-bold' : s.current ? 'bg-emerald-900/30 text-emerald-400' : 'bg-slate-700/50 text-slate-400';
        let eco;
        if (revenuImposable) { const av = PatrimoineSimulator.calculerImpot(revenuImposable - cumul, nbParts); cumul += s.amount; eco = av - PatrimoineSimulator.calculerImpot(revenuImposable - cumul, nbParts); }
        else eco = Math.round(s.amount * tmiAvant / 100);
        rows += '<div class="flex items-center gap-3 rounded-lg px-4 py-3 ' + bg + '"><span class="text-xs font-bold rounded-full w-7 h-7 flex items-center justify-center ' + numBg + '">' + (i+1) + '</span><div class="flex-1"><div class="flex items-center gap-2"><span class="text-sm font-semibold text-white">' + s.label + '</span>' + (s.note ? '<span class="text-[10px] px-1.5 py-0.5 rounded ' + noteBg + '">' + s.note + '</span>' : '') + '</div>' + (s.urgent ? '<p class="text-[11px] text-amber-300/80 mt-0.5">Perdu apr\u00E8s le 31 d\u00E9cembre s\'il n\'est pas consomm\u00E9</p>' : '') + '</div><div class="text-right"><p class="text-sm font-bold ' + amtColor + '">' + formatMontant(s.amount) + ' \u20AC</p><p class="text-[10px] text-slate-500">\u00E9co. ~' + formatMontant(eco) + ' \u20AC</p></div></div>';
    });
    return '<div class="bg-slate-900/80 border border-slate-700 rounded-2xl p-5"><h3 class="text-base font-bold text-white mb-1 flex items-center gap-2">\uD83D\uDCCB Votre plan de versement</h3><p class="text-xs text-slate-500 mb-4">Ordre d\'imputation : plafond de l\'ann\u00E9e, puis reliquats du plus ancien au plus r\u00E9cent</p><div class="space-y-2">' + rows + '</div><div class="mt-3 pt-3 border-t border-slate-700/50 flex justify-between items-center"><span class="text-sm text-slate-400">Total</span><span class="text-lg font-black text-emerald-400">' + formatMontant(vMax) + ' \u20AC \u2192 \u00E9co. ' + formatMontant(ecoMax) + ' \u20AC</span></div></div>';
}

function runScenarioPER({ revenuBrut, revenuNetImposable, statut, nbParts, plafondsReportables, perVersement }) {
    let rpn, ab, nib;
    if (revenuNetImposable != null && revenuNetImposable > 0) {
        // Mode direct : utilisateur fournit le net imposable (ex: depuis l'avis d'impôt)
        nib = revenuNetImposable;
        const isTNS = (statut === 'independant');
        if (isTNS) {
            // TNS : pas d'abattement 10% → revenu pro net = net imposable directement
            rpn = nib;
            ab = 0;
        } else {
            // Salarié : reverse-engineer revenuProNet pour le calcul du plafond PER
            // abattement = min(rpn × 0,10, 14 171) — barème 2026
            const rpnEstime = nib / 0.9;
            const abMax = PatrimoineSimulator.getConstantesPER().ABATTEMENT_FRAIS_PRO.plafond;
            if (rpnEstime > abMax * 10) {
                rpn = nib + abMax;
            } else {
                rpn = rpnEstime;
            }
            ab = rpn - nib;
        }
    } else {
        const tc = PatrimoineSimulator.getTauxCharges(statut, null, revenuBrut);
        rpn = revenuBrut * (1 - tc);
        ab = PatrimoineSimulator.calculerAbattementFraisPro(rpn, statut);
        nib = rpn - ab;
    }
    const { plafondN, plafondsParAnnee:ppa, totalDisponible:td, totalReports:tr, dejaVerse, estime } = PatrimoineSimulator.calculerPlafondsPER(rpn, plafondsReportables, statut);
    const { utilisation:u, perDeductible:pd, perNonDeductible:pnd, plafondsRestants:pr } = PatrimoineSimulator.allouerVersementPER(perVersement, ppa);
    // « Sans PER » = sans versement SUPPLÉMENTAIRE : les versements déjà faits sont déjà déduits
    const nisp = nib - (dejaVerse||0), niap = nisp - pd;
    const isp = PatrimoineSimulator.calculerImpot(nisp, nbParts), iap = PatrimoineSimulator.calculerImpot(niap, nbParts);
    const pan = PatrimoineSimulator.calculerPlafondsAnneeProchaine(pr);
    return { revenuProNet:rpn, abattementFraisPro:ab, netImposableSansPER:nisp, netImposableAvecPER:niap, impotSansPER:isp, impotAvecPER:iap, gainFiscal:isp-iap, perVersement, perDeductible:pd, perNonDeductible:pnd, plafondN, plafondTotal:td, dejaVerse:dejaVerse||0, plafondEstime:estime, totalReports:tr, utilisation:u, plafondsParAnnee:ppa, plafondsRestants:pr, plafondsAnneeProchaine:pan, tmiAvant:PatrimoineSimulator.getTauxMarginal(nisp,nbParts), tmiApres:PatrimoineSimulator.getTauxMarginal(niap,nbParts) };
}

// Champs « Paramètres avancés » : reliquats N-3/N-2/N-1, plafond calculé de l'avis, versements déjà faits
function lirePlafondsReportablesPER() {
    const v = id => parseFloat((document.getElementById(id)?.value || '0').replace(/\s/g, '').replace(',', '.')) || 0;
    return { n3: v('plafond-n3-simple'), n2: v('plafond-n2-simple'), n1: v('plafond-n1-simple'), avis: v('plafond-avis-simple'), dejaVerse: v('per-deja-verse-simple') };
}

function appliquerBaremeChoisi() {
    PatrimoineSimulator.setBareme(document.getElementById('bareme-impot')?.value || 'rev2026');
}

// Mode « fiche de paie » : le net imposable du bulletin est AVANT l'abattement 10 % (frais pro).
// On le convertit en revenu net imposable « avis » pour réutiliser le reste du calcul.
function netImposableAvisDepuisSaisie(montant, mode, statut) {
    if (mode !== 'fiche') return montant;
    return montant - PatrimoineSimulator.calculerAbattementFraisPro(montant, statut);
}

function afficherSynthesePER() {
    const brutInput = document.getElementById('salaire-brut-simple');
    const statutSelect = document.getElementById('statut-simple');
    const situationSelect = document.getElementById('situation-familiale');
    const n3Input = document.getElementById('plafond-n3-simple');
    const n2Input = document.getElementById('plafond-n2-simple');
    const n1Input = document.getElementById('plafond-n1-simple');
    const resultatElement = document.getElementById('resultat-synthese');
    const alerteN3 = document.getElementById('alerte-n3');
    if (!brutInput || !resultatElement) return;
    appliquerBaremeChoisi();
    if (document.querySelector('input[name="revenu-mode"]:checked')?.value === 'fiche' && moisPER.some(m => num(m.ni) > 0)) totauxMoisPER();
    const montantSaisi = parseFloat(brutInput.value.replace(/\s/g, '').replace(',', '.'));
    if (!montantSaisi || montantSaisi <= 0) { resultatElement.innerHTML = '<div class="bg-red-900/30 border border-red-700 rounded-xl p-4 text-sm text-red-200"><p><strong>Erreur :</strong> saisir un revenu valide.</p></div>'; return; }

    // Mode de saisie : brut ou net imposable
    const revenuMode = document.querySelector('input[name="revenu-mode"]:checked')?.value || 'brut';
    const statutTmp = statutSelect?.value || 'salarie';

    // Si net imposable, convertir en brut équivalent pour réutiliser la logique existante
    let brut;
    if (revenuMode === 'net' || revenuMode === 'fiche') {
        const nib = netImposableAvisDepuisSaisie(montantSaisi, revenuMode, statutTmp);
        const isTNS = (statutTmp === 'independant');
        let rpn;
        if (isTNS) {
            // TNS : pas d'abattement 10% → rpn = nib directement
            rpn = nib;
        } else {
            // Salarié : abattement 10% plafonné à 14 171€ (barème 2026)
            const rpnEstime = nib / 0.9;
            const abMax = PatrimoineSimulator.getConstantesPER().ABATTEMENT_FRAIS_PRO.plafond;
            rpn = rpnEstime > abMax * 10 ? nib + abMax : rpnEstime;
        }
        brut = PatrimoineSimulator.brutDepuisRevenuPro(rpn, statutTmp);
    } else {
        brut = montantSaisi;
    }

    const statut = statutTmp;
    const nbParts = parseFloat(situationSelect?.value || '1');
    const isTNS = (statut === 'independant');
    const statutLabels = {salarie:'Salari\u00E9',cadre:'Cadre',fonctionnaire:'Fonctionnaire',independant:'TNS'};
    const statutLabel = statutLabels[statut] || 'Salari\u00E9';
    const plafondsReportables = lirePlafondsReportablesPER();
    PatrimoineSimulator.calculerSimulationFiscale({revenuBrut:brut,typeRevenu:statut,nbParts,perPourcentage:0,plafondsReportables});
    if (alerteN3) alerteN3.classList.toggle('hidden', plafondsReportables.n3 <= 0);
    const tauxCharges = PatrimoineSimulator.getTauxCharges(statut, null, brut);
    const revenuProNet = brut * (1 - tauxCharges);
    const abattement = PatrimoineSimulator.calculerAbattementFraisPro(revenuProNet, statut);
    const plInfo = PatrimoineSimulator.calculerPlafondsPER(revenuProNet, plafondsReportables, statut);
    const { plafondN, totalDisponible, totalReports } = plInfo;
    const _PASS = PatrimoineSimulator.getConstantesPER().PASS_REF;
    const plafondTheorique = isTNS ? Math.round(Math.min(revenuProNet,_PASS*8)*0.10+Math.max(0,Math.min(revenuProNet,_PASS*8)-_PASS)*0.15) : Math.round((revenuProNet-abattement)*0.10);
    const scenSansPER = runScenarioPER({revenuBrut:brut,statut,nbParts,plafondsReportables,perVersement:0});
    const revenuImposable = scenSansPER.netImposableSansPER;
    const tmiAvant = scenSansPER.tmiAvant;
    const impotAvant = scenSansPER.impotSansPER;
    const optimisation = PatrimoineSimulator.calculerVersementOptimalPourChangerTranche(revenuImposable,plafondsReportables,nbParts,statut,revenuProNet);
    const versementOptimal = optimisation.versementOptimal;
    let impotOptimal=impotAvant, tmiApresOptimal=tmiAvant, economieOptimal=0, nextYearOptimal={n3:0,n2:0,n1:0};
    if (versementOptimal > 0) { const so=runScenarioPER({revenuBrut:brut,statut,nbParts,plafondsReportables,perVersement:versementOptimal}); impotOptimal=so.impotAvecPER; tmiApresOptimal=so.tmiApres; economieOptimal=impotAvant-impotOptimal; nextYearOptimal=so.plafondsAnneeProchaine; }
    const versementMax = totalDisponible;
    let impotMax=impotAvant, tmiApresMax=tmiAvant, economieMax=0, scenMax=scenSansPER;
    if (versementMax > 0) { scenMax=runScenarioPER({revenuBrut:brut,statut,nbParts,plafondsReportables,perVersement:versementMax}); impotMax=scenMax.impotAvecPER; tmiApresMax=scenMax.tmiApres; economieMax=impotAvant-impotMax; }
    const repartitionMax = scenMax.utilisation || {n3:0,n2:0,n1:0,n:0};
    const constantes = PatrimoineSimulator.getConstantesPER();
    const ANNEE = constantes.ANNEE_SIMULATION;
    const horizonRetraite=20, rendementAnnuel=0.04;
    const pvEst = versementMax*(Math.pow(1+rendementAnnuel,horizonRetraite)-1);
    const fiscSortie = PatrimoineSimulator.estimerFiscaliteSortiePER(versementMax,pvEst,tmiApresMax);
    const canDropTMI = tmiApresMax < tmiAvant;
    const hasOptimal = versementOptimal > 0 && optimisation.peutChangerTranche;

    let html = '<div class="space-y-5">';
    html += '<div class="bg-gradient-to-br from-emerald-900/30 to-slate-900/60 border border-emerald-700/40 rounded-2xl p-6 md:p-8 text-center"><p class="text-sm text-slate-400 mb-1">Votre \u00E9conomie d\'imp\u00F4t maximale</p><p class="text-5xl md:text-6xl font-black text-emerald-400 tracking-tight">' + formatMontant(economieMax) + ' \u20AC</p><p class="text-sm text-slate-400 mt-2">en versant <strong class="text-white">' + formatMontant(versementMax) + ' \u20AC</strong> sur votre PER</p>' + (canDropTMI ? '<p class="text-sm text-emerald-300 mt-1">TMI : <strong class="text-orange-400">' + tmiAvant + '%</strong> \u2192 <strong class="text-emerald-400">' + tmiApresMax + '%</strong></p>' : '') + '</div>';
    html += buildBreakdownHTML(brut, tauxCharges, revenuProNet, abattement, revenuImposable, isTNS, statutLabel, nbParts, tmiAvant, impotAvant, revenuMode);
    const pasCumul = parseFloat((document.getElementById('pas-cumul-simple')?.value || '').replace(/\s/g, '').replace(',', '.')) || 0;
    html += buildBaremeHTML(revenuImposable, nbParts, totalDisponible, ANNEE);
    window._perResteCtx = { brut, statut, nbParts, plafondsReportables, pas: pasCumul, plafond: totalDisponible, impot0: impotAvant };
    if (pasCumul > 0) {
        html += buildEcartPASHTML(impotAvant, pasCumul, plafondsReportables.dejaVerse > 0);
        html += buildResteAPayerHTML(window._perResteCtx, versementOptimal > 0 && optimisation.peutChangerTranche ? versementOptimal : 0);
    }
    html += buildPlafondHTML(plafondN, plafondTheorique, revenuImposable, plafondsReportables, totalDisponible, totalReports, isTNS, constantes, plInfo);
    html += '<div class="bg-slate-900/80 border border-slate-700 rounded-2xl p-5"><h3 class="text-base font-bold text-white mb-4 flex items-center gap-2">\uD83D\uDCC8 Comparatif des sc\u00E9narios</h3><div class="overflow-x-auto"><table class="min-w-full text-sm text-slate-200 border-collapse"><thead><tr class="bg-slate-800/80 text-slate-300"><th class="px-3 py-3 text-left font-semibold rounded-tl-lg">Sc\u00E9nario</th><th class="px-3 py-3 text-right font-semibold">Versement</th><th class="px-3 py-3 text-right font-semibold">Imp\u00F4t</th><th class="px-3 py-3 text-right font-semibold">\u00C9conomie</th><th class="px-3 py-3 text-right font-semibold rounded-tr-lg">TMI</th></tr></thead><tbody>';
    html += '<tr class="border-t border-slate-700"><td class="px-3 py-3 text-slate-400">Sans PER</td><td class="px-3 py-3 text-right text-slate-400">0 \u20AC</td><td class="px-3 py-3 text-right">' + formatMontant(impotAvant) + ' \u20AC</td><td class="px-3 py-3 text-right text-slate-400">\u2014</td><td class="px-3 py-3 text-right">' + formatPct(tmiAvant) + '</td></tr>';
    if (versementOptimal > 0) html += '<tr class="border-t border-slate-700 ' + (hasOptimal ? 'bg-purple-900/20' : '') + '"><td class="px-3 py-3"><span class="' + (hasOptimal ? 'text-purple-300 font-medium' : 'text-slate-300') + '">' + (hasOptimal ? '\u2605 ' : '') + 'Optimal</span><div class="text-xs text-slate-500 mt-0.5">' + (hasOptimal ? tmiAvant+'% \u2192 '+tmiApresOptimal+'%' : 'Plafond insuffisant') + '</div></td><td class="px-3 py-3 text-right">' + formatMontant(versementOptimal) + ' \u20AC</td><td class="px-3 py-3 text-right">' + formatMontant(impotOptimal) + ' \u20AC</td><td class="px-3 py-3 text-right text-emerald-400 font-medium">' + formatMontant(economieOptimal) + ' \u20AC</td><td class="px-3 py-3 text-right">' + formatPct(tmiApresOptimal) + '</td></tr>';
    html += '<tr class="border-t border-slate-700 bg-emerald-900/10"><td class="px-3 py-3"><span class="text-emerald-300 font-semibold">\u2B06 Maximum</span><div class="text-xs text-slate-500 mt-0.5">Tout le plafond</div></td><td class="px-3 py-3 text-right text-emerald-300 font-semibold">' + formatMontant(versementMax) + ' \u20AC</td><td class="px-3 py-3 text-right">' + formatMontant(impotMax) + ' \u20AC</td><td class="px-3 py-3 text-right text-emerald-400 font-black text-base">' + formatMontant(economieMax) + ' \u20AC</td><td class="px-3 py-3 text-right">' + formatPct(tmiApresMax) + '</td></tr>'
        + '<tr class="border-t-2 border-sky-700/60 bg-sky-900/15"><td class="px-3 py-3"><span class="text-sky-300 font-semibold">\u270F\uFE0F Mon versement</span><div class="text-xs text-slate-500 mt-0.5" id="mv-reste">' + (pasCumul > 0 ? 'Saisissez un montant' : 'Renseignez le pr\u00E9l\u00E8vement \u00E0 la source pour voir le reste \u00E0 payer') + '</div></td><td class="px-3 py-3 text-right"><input id="per-mon-versement" type="number" min="0" step="100" placeholder="Ex : 3000" class="w-28 text-right rounded bg-slate-800/70 border border-sky-700/60 px-2 py-1 text-white" oninput="majMonVersementPER(this.value)"></td><td class="px-3 py-3 text-right" id="mv-impot">\u2014</td><td class="px-3 py-3 text-right text-emerald-400 font-bold" id="mv-eco">\u2014</td><td class="px-3 py-3 text-right" id="mv-tmi">\u2014</td></tr>'
        + '</tbody></table></div></div>';
    html += buildPlanVersementHTML(repartitionMax, plafondsReportables, plafondN, tmiAvant, versementMax, economieMax, ANNEE, revenuImposable, nbParts);
    if (plafondsReportables.n3 > 0) { const eN3=Math.round(plafondsReportables.n3*tmiAvant/100); html += '<div class="bg-amber-900/20 border border-amber-600/40 rounded-xl p-4"><div class="flex items-start gap-3"><span class="text-amber-400 text-xl mt-0.5">\uD83D\uDEA8</span><div><p class="text-sm font-bold text-amber-300">N-3 : ' + formatMontant(plafondsReportables.n3) + ' \u20AC perdus au 31 d\u00E9cembre ' + ANNEE + '</p><p class="text-xs text-slate-300 mt-1">Pour les utiliser, versez au moins <strong class="text-white">' + formatMontant(plafondN + plafondsReportables.n3) + ' \u20AC</strong> (plafond de l\'ann\u00E9e d\'abord). Cette tranche N-3 = <strong class="text-emerald-400">' + formatMontant(eN3) + ' \u20AC</strong> d\'\u00E9conomie.</p></div></div></div>'; }
    if (hasOptimal) html += '<div class="bg-purple-900/20 border border-purple-700/40 rounded-xl p-4"><div class="flex items-start gap-3"><span class="text-purple-400 text-xl mt-0.5">\u2605</span><div><p class="text-sm font-bold text-purple-300">' + formatMontant(versementOptimal) + ' \u20AC suffisent pour passer de ' + tmiAvant + '% \u00E0 ' + tmiApresOptimal + '%</p><p class="text-xs text-slate-300 mt-1">\u00C9conomie : <strong class="text-emerald-400">' + formatMontant(economieOptimal) + ' \u20AC</strong>. Au-del\u00E0, chaque euro est d\u00E9ductible \u00E0 ' + tmiApresOptimal + '%.</p></div></div></div>';
    html += '<div class="bg-slate-900/80 border border-slate-700 rounded-2xl p-5"><h3 class="text-base font-bold text-white mb-3 flex items-center gap-2"><span class="text-orange-400">\u2696\uFE0F</span> Fiscalit\u00E9 \u00E0 la sortie <span class="text-xs font-normal text-slate-500">(estimation ' + horizonRetraite + ' ans)</span></h3><div class="grid md:grid-cols-2 gap-4 text-sm mb-3"><div class="bg-emerald-900/15 rounded-lg p-3 text-center"><p class="text-xs text-slate-400 mb-1">\u00C9conomie aujourd\'hui</p><p class="text-xl font-bold text-emerald-400">+' + formatMontant(economieMax) + ' \u20AC</p></div><div class="bg-orange-900/15 rounded-lg p-3 text-center"><p class="text-xs text-slate-400 mb-1">Imp\u00F4t \u00E0 la sortie</p><p class="text-xl font-bold text-orange-400">\u2212' + formatMontant(fiscSortie.totalFiscaliteSortie) + ' \u20AC</p></div></div><div class="p-3 rounded-lg text-xs ' + (tmiApresMax >= 30 ? 'bg-orange-900/10 border border-orange-800/30 text-orange-200' : 'bg-emerald-900/10 border border-emerald-800/30 text-emerald-200') + '">' + fiscSortie.avertissement + '</div><div class="mt-3 bg-slate-800/40 rounded-lg p-3 text-xs text-slate-400 leading-relaxed"><strong class="text-slate-300">Comment \u00E7a marche :</strong> le capital vers\u00E9 (d\u00E9duit \u00E0 l\'entr\u00E9e) est r\u00E9impos\u00E9 au bar\u00E8me IR. Les plus-values sont tax\u00E9es au PFU (31,4 % depuis 2026). Si votre TMI baisse \u00E0 la retraite, vous gagnez la diff\u00E9rence.</div></div>';
    html += '<div class="bg-gradient-to-r from-slate-900 to-slate-900/80 border border-emerald-700/30 rounded-xl p-5 text-center"><p class="text-sm text-slate-300 mb-1">Pour maximiser votre avantage fiscal :</p><p class="text-xl font-bold text-white">Versez <span class="text-emerald-400">' + formatMontant(versementMax) + ' \u20AC</span> avant le 31 d\u00E9cembre ' + ANNEE + '</p>' + (plafondsReportables.n3 > 0 ? '<p class="text-sm text-amber-400 mt-2 font-medium">\uD83D\uDEA8 Dont ' + formatMontant(plafondsReportables.n3) + ' \u20AC de N-3 qui p\u00E9riment fin ' + ANNEE + '</p>' : '') + '<p class="text-xs text-slate-500 mt-2">\u00C9conomie imm\u00E9diate : <strong class="text-emerald-400">' + formatMontant(economieMax) + ' \u20AC</strong></p></div>';
    html += '<div class="bg-slate-900/80 border border-slate-700 rounded-2xl p-5"><h3 class="text-sm font-semibold text-slate-400 mb-3">\u2139\uFE0F R\u00E9f\u00E9rences ' + ANNEE + '</h3><div class="grid md:grid-cols-2 gap-3 text-xs text-slate-400"><div>PASS : <strong class="text-slate-300">' + formatMontant(constantes.PASS_REF) + ' \u20AC</strong></div><div>Plancher PER salari\u00E9 (PASS ' + (ANNEE-1) + ') : <strong class="text-slate-300">' + formatMontant(constantes.PLAFOND_PER_MIN) + ' \u20AC</strong></div><div>Plafond salari\u00E9s : <strong class="text-slate-300">' + formatMontant(constantes.PLAFOND_PER_MAX) + ' \u20AC</strong></div><div>Plafond TNS : <strong class="text-slate-300">' + formatMontant(constantes.PLAFOND_TNS_MAX) + ' \u20AC</strong></div><div>Abattement frais pro : 10% (max ' + formatMontant(constantes.ABATTEMENT_FRAIS_PRO.plafond) + ' \u20AC)</div><div>Reports 3 ans (plafonds \u2264 2025), 5 ans d\u00E8s 2026 \u2022 ann\u00E9e d\'abord, puis plus ancien \u2022 D\u00E9blocage : RP, invalidit\u00E9</div></div></div>';
    html += '</div>';
    resultatElement.innerHTML = html;
    resultatElement.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ==========================================
// 🎯 CALCUL INVERSÉ : VERSEMENT PER POUR ATTEINDRE UN IMPÔT CIBLE
// ==========================================
function calculerVersementPourCible({ revenuBrut, revenuNetImposable, statut, nbParts, plafondsReportables, impotCible }) {
    // Borne haute = revenu imposable max (ne sert à rien d'aller au-delà)
    const scenInitial = runScenarioPER({ revenuBrut, revenuNetImposable, statut, nbParts, plafondsReportables, perVersement: 0 });
    const impotInitial = scenInitial.impotSansPER;
    const tdMax = scenInitial.plafondTotal; // plafond PER total disponible

    // Si l'impôt cible est déjà ≥ impôt actuel, aucun versement nécessaire
    if (impotCible >= impotInitial) {
        return {
            atteignable: true,
            versementNecessaire: 0,
            versementApplique: 0,
            impotResultant: impotInitial,
            impotInitial,
            plafondMax: tdMax,
            plafondDepasse: false,
            economieRealisee: 0,
            tmiApres: scenInitial.tmiAvant,
            message: "Votre impôt actuel est déjà inférieur ou égal à votre cible."
        };
    }

    // Dichotomie sur le versement PER pour atteindre l'impôt cible
    let lo = 0;
    let hi = scenInitial.netImposableSansPER; // borne haute théorique = revenu imposable
    let versementCalcule = 0;
    let scenFinal = scenInitial;

    for (let i = 0; i < 40; i++) {
        const mid = (lo + hi) / 2;
        const scen = runScenarioPER({ revenuBrut, revenuNetImposable, statut, nbParts, plafondsReportables, perVersement: mid });
        scenFinal = scen;
        const diff = scen.impotAvecPER - impotCible;

        if (Math.abs(diff) < 1) {
            versementCalcule = mid;
            break;
        }
        if (diff > 0) lo = mid; else hi = mid;
        versementCalcule = mid;
    }

    versementCalcule = Math.round(versementCalcule);
    const plafondDepasse = versementCalcule > tdMax;

    // Si dépasse le plafond, on calcule le scénario réel avec le plafond max
    let versementApplique = versementCalcule;
    let impotResultant = scenFinal.impotAvecPER;
    let economieRealisee = impotInitial - impotResultant;
    let tmiApres = scenFinal.tmiApres;
    let utilisationPlafonds = scenFinal.utilisation;

    if (plafondDepasse) {
        const scenMax = runScenarioPER({ revenuBrut, revenuNetImposable, statut, nbParts, plafondsReportables, perVersement: tdMax });
        versementApplique = tdMax;
        impotResultant = scenMax.impotAvecPER;
        economieRealisee = impotInitial - impotResultant;
        tmiApres = scenMax.tmiApres;
        utilisationPlafonds = scenMax.utilisation;
    } else {
        // Recalcul exact pour récupérer la répartition FIFO précise
        const scenExact = runScenarioPER({ revenuBrut, revenuNetImposable, statut, nbParts, plafondsReportables, perVersement: versementCalcule });
        utilisationPlafonds = scenExact.utilisation;
    }

    return {
        atteignable: !plafondDepasse,
        versementNecessaire: versementCalcule,
        versementApplique,
        impotResultant,
        impotInitial,
        plafondMax: tdMax,
        plafondDepasse,
        economieRealisee,
        tmiApres,
        tmiAvant: scenInitial.tmiAvant,
        utilisation: utilisationPlafonds || { n3: 0, n2: 0, n1: 0, n: 0 }
    };
}

function afficherCibleImpot() {
    const brutInput = document.getElementById('salaire-brut-simple');
    const cibleInput = document.getElementById('cible-impot');
    const statutSelect = document.getElementById('statut-simple');
    const situationSelect = document.getElementById('situation-familiale');
    const n3Input = document.getElementById('plafond-n3-simple');
    const n2Input = document.getElementById('plafond-n2-simple');
    const n1Input = document.getElementById('plafond-n1-simple');
    const resultEl = document.getElementById('resultat-cible-impot');
    if (!brutInput || !cibleInput || !resultEl) return;
    appliquerBaremeChoisi();

    const montantSaisi = parseFloat(brutInput.value.replace(/\s/g, '').replace(',', '.'));
    if (!montantSaisi || montantSaisi <= 0) {
        resultEl.classList.remove('hidden');
        resultEl.innerHTML = '<div class="bg-red-900/30 border border-red-700 rounded-xl p-4 text-sm text-red-200"><strong>Erreur :</strong> renseignez d\'abord votre revenu ci-dessus.</div>';
        return;
    }

    // Mode de saisie revenu : brut (défaut) ou net imposable
    const revenuMode = document.querySelector('input[name="revenu-mode"]:checked')?.value || 'brut';
    const revenuBrut = revenuMode === 'brut' ? montantSaisi : null;
    const revenuNetImposable = revenuMode !== 'brut' ? netImposableAvisDepuisSaisie(montantSaisi, revenuMode, statutSelect?.value || 'salarie') : null;

    const valeurSaisie = parseFloat(cibleInput.value) || 0;
    const mode = document.querySelector('input[name="cible-mode"]:checked')?.value || 'economiser';
    const statut = statutSelect?.value || 'salarie';
    const nbParts = parseFloat(situationSelect?.value || '1');
    const plafondsReportables = lirePlafondsReportablesPER();

    // Calcul de l'impôt initial pour convertir "économiser X" en "atteindre Y"
    const scenInit = runScenarioPER({ revenuBrut, revenuNetImposable, statut, nbParts, plafondsReportables, perVersement: 0 });
    const impotInitial = scenInit.impotSansPER;

    let impotCible;
    if (mode === 'economiser') {
        impotCible = Math.max(0, impotInitial - valeurSaisie);
    } else {
        impotCible = valeurSaisie;
    }

    const r = calculerVersementPourCible({ revenuBrut, revenuNetImposable, statut, nbParts, plafondsReportables, impotCible });
    r.mode = mode;
    r.valeurSaisie = valeurSaisie;

    // Helper : génère le plan de versement FIFO
    const buildPlanFIFO = (utilisation, totalVerse) => {
        const u = utilisation || { n3: 0, n2: 0, n1: 0, n: 0 };
        const ordre = [
            { key: 'n',  label: 'Plafond N (année courante)', priorite: '① Imputé en 1er', urgent: false, description: 'Plafond de cette année — consommé en premier' },
            { key: 'n3', label: 'Plafond N-3', priorite: '② Puis', urgent: true, description: 'Dernière année — perdu au 31/12 s\'il reste' },
            { key: 'n2', label: 'Plafond N-2', priorite: '③ Puis', urgent: false, description: 'Reportable encore 1 an' },
            { key: 'n1', label: 'Plafond N-1', priorite: '④ Puis', urgent: false, description: 'Reportable encore 2 ans' }
        ];
        const lignes = ordre.filter(o => (u[o.key] || 0) > 0);
        if (lignes.length === 0) return '';

        let rows = '';
        lignes.forEach((o, i) => {
            const montant = u[o.key];
            const bg = o.urgent ? 'bg-amber-900/20 border-amber-700/40' : (i === 0 ? 'bg-purple-900/15 border-purple-700/30' : 'bg-slate-800/40 border-slate-700/40');
            const labelColor = o.urgent ? 'text-amber-300' : 'text-purple-300';
            rows += `
                <div class="flex items-center justify-between gap-3 rounded-lg px-3 py-2 border ${bg}">
                    <div class="flex-1 min-w-0">
                        <div class="flex items-center gap-2">
                            <span class="text-[10px] font-bold ${labelColor} bg-slate-900/60 px-1.5 py-0.5 rounded">${o.priorite}</span>
                            <span class="text-sm font-semibold text-white">${o.label}</span>
                        </div>
                        <p class="text-[11px] text-slate-400 mt-0.5">${o.description}</p>
                    </div>
                    <div class="text-right">
                        <p class="text-base font-bold text-white">${formatMontant(montant)} €</p>
                    </div>
                </div>`;
        });

        return `
            <div class="mt-4 bg-slate-900/60 rounded-xl p-4 border border-slate-700/50">
                <h4 class="text-sm font-bold text-white mb-3 flex items-center gap-2">
                    📋 Plan de versement (ordre FIFO)
                </h4>
                <div class="space-y-2">${rows}</div>
                <p class="text-[11px] text-slate-500 mt-3">
                    💡 Les plafonds les plus anciens sont utilisés en premier pour éviter qu'ils ne périment.
                </p>
            </div>`;
    };

    let html = '';

    if (r.versementNecessaire === 0 && r.impotInitial <= impotCible) {
        html = `
            <div class="bg-emerald-900/20 border border-emerald-700/40 rounded-2xl p-5">
                <p class="text-sm text-emerald-300 font-semibold">✅ Aucun versement nécessaire</p>
                <p class="text-xs text-slate-300 mt-2">${r.message}</p>
                <p class="text-xs text-slate-400 mt-2">Impôt actuel : <strong class="text-white">${formatMontant(r.impotInitial)} €</strong></p>
            </div>`;
    } else if (r.atteignable) {
        // Dans le plafond ✅
        const introText = r.mode === 'economiser'
            ? `Pour économiser <strong class="text-white">${formatMontant(r.valeurSaisie)} €</strong> d'impôt :`
            : `Pour atteindre <strong class="text-white">${formatMontant(impotCible)} €</strong> d'impôt :`;
        html = `
            <div class="bg-gradient-to-br from-purple-900/30 to-emerald-900/20 border border-purple-700/40 rounded-2xl p-5 md:p-6">
                <p class="text-xs text-slate-400 mb-1">${introText}</p>
                <p class="text-4xl md:text-5xl font-black text-purple-400 tracking-tight">${formatMontant(r.versementNecessaire)} €</p>
                <p class="text-xs text-slate-400 mt-1">à verser sur votre PER</p>

                <div class="mt-4 grid grid-cols-2 md:grid-cols-3 gap-3 text-xs">
                    <div class="bg-slate-900/60 rounded-lg p-3">
                        <p class="text-slate-500">Impôt avant</p>
                        <p class="text-base font-bold text-orange-400">${formatMontant(r.impotInitial)} €</p>
                    </div>
                    <div class="bg-slate-900/60 rounded-lg p-3">
                        <p class="text-slate-500">Impôt après</p>
                        <p class="text-base font-bold text-emerald-400">${formatMontant(r.impotResultant)} €</p>
                    </div>
                    <div class="bg-slate-900/60 rounded-lg p-3">
                        <p class="text-slate-500">Économie</p>
                        <p class="text-base font-bold text-emerald-400">${formatMontant(r.economieRealisee)} €</p>
                    </div>
                </div>

                <div class="mt-3 text-xs text-slate-400">
                    Plafond PER disponible : <strong class="text-slate-200">${formatMontant(r.plafondMax)} €</strong>
                    · TMI : <strong class="text-orange-400">${r.tmiAvant}%</strong> → <strong class="text-emerald-400">${r.tmiApres}%</strong>
                </div>
                ${buildPlanFIFO(r.utilisation, r.versementNecessaire)}
            </div>`;
    } else {
        // Dépasse le plafond ⚠️
        const introText = r.mode === 'economiser'
            ? `Pour économiser <strong class="text-white">${formatMontant(r.valeurSaisie)} €</strong> d'impôt`
            : `Pour atteindre <strong class="text-white">${formatMontant(impotCible)} €</strong> d'impôt`;
        html = `
            <div class="bg-gradient-to-br from-amber-900/30 to-slate-900/60 border border-amber-700/40 rounded-2xl p-5 md:p-6">
                <p class="text-sm text-amber-300 font-semibold mb-2">⚠️ Cible non atteignable avec votre plafond actuel</p>
                <p class="text-xs text-slate-300 mb-4">
                    ${introText}, il faudrait verser
                    <strong class="text-amber-400">${formatMontant(r.versementNecessaire)} €</strong> mais votre plafond PER total
                    n'est que de <strong class="text-amber-400">${formatMontant(r.plafondMax)} €</strong>.
                </p>

                <div class="bg-slate-900/60 rounded-xl p-4 border border-purple-700/30">
                    <p class="text-xs text-slate-400 mb-1">Maximum possible avec votre plafond :</p>
                    <p class="text-3xl font-black text-purple-400">${formatMontant(r.versementApplique)} €</p>
                    <div class="mt-3 grid grid-cols-2 md:grid-cols-3 gap-3 text-xs">
                        <div class="bg-slate-900/80 rounded-lg p-3">
                            <p class="text-slate-500">Impôt avant</p>
                            <p class="text-base font-bold text-orange-400">${formatMontant(r.impotInitial)} €</p>
                        </div>
                        <div class="bg-slate-900/80 rounded-lg p-3">
                            <p class="text-slate-500">Impôt après</p>
                            <p class="text-base font-bold text-emerald-400">${formatMontant(r.impotResultant)} €</p>
                        </div>
                        <div class="bg-slate-900/80 rounded-lg p-3">
                            <p class="text-slate-500">Économie max</p>
                            <p class="text-base font-bold text-emerald-400">${formatMontant(r.economieRealisee)} €</p>
                        </div>
                    </div>
                    <p class="text-xs text-slate-400 mt-3">
                        TMI : <strong class="text-orange-400">${r.tmiAvant}%</strong> → <strong class="text-emerald-400">${r.tmiApres}%</strong>
                        · Reste après PER : <strong class="text-orange-300">${formatMontant(r.impotResultant)} €</strong> d'impôt
                    </p>
                </div>
                ${buildPlanFIFO(r.utilisation, r.versementApplique)}
            </div>`;
    }

    resultEl.classList.remove('hidden');
    resultEl.innerHTML = html;
    resultEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

window.calculerVersementPourCible = calculerVersementPourCible;
window.afficherCibleImpot = afficherCibleImpot;

function calculerFiscalite() {
    const brut = parseFloat(document.getElementById("brut-annuel")?.value);
    if (!brut) return;
    const charges = parseFloat(document.getElementById("taux-charges")?.value) / 100;
    const perPct = parseFloat(document.getElementById("per-pourcentage")?.value) / 100;
    const typeRevenu = document.getElementById("type-revenu")?.value || 'salarie';
    const nbParts = parseFloat(document.getElementById("nb-parts")?.value) || 1;
    const plafondsReportables = { n1:parseFloat(document.getElementById("plafond-n1")?.value)||0, n2:parseFloat(document.getElementById("plafond-n2")?.value)||0, n3:parseFloat(document.getElementById("plafond-n3")?.value)||0 };
    const r = PatrimoineSimulator.calculerSimulationFiscale({revenuBrut:brut,typeRevenu,tauxCharges:charges,perPourcentage:perPct,nbParts,plafondsReportables});
    const el = {"impot-sans-per":`${formatMontant(r.impotSansPER)} \u20AC`,"impot-avec-per":`${formatMontant(r.impotAvecPER)} \u20AC`,"gain-fiscal":`${formatMontant(r.gainFiscal)} \u20AC`,"net-sans-per":`${formatMontant(r.netDispoSansPER)} \u20AC`,"net-avec-per":`${formatMontant(r.netDispoAvecPER)} \u20AC`,"patrimoine-total":`${formatMontant(r.patrimoineGlobal)} \u20AC`};
    Object.entries(el).forEach(([id,v]) => { const e=document.getElementById(id); if(e)e.textContent=v; });
}

// ==========================================
// 💾 Sauvegarde locale de la saisie PER (localStorage, rien n'est envoyé)
// ==========================================
const PER_SAISIE_KEY = 'per_simulateur_saisie_v1';
const PER_SAISIE_IDS = ['salaire-brut-simple','situation-familiale','statut-simple','pas-cumul-simple','plafond-n3-simple','plafond-n2-simple','plafond-n1-simple','plafond-avis-simple','per-deja-verse-simple','cible-impot','bareme-impot'];

function sauvegarderSaisiePER() {
    try {
        const data = { mode: document.querySelector('input[name="revenu-mode"]:checked')?.value || 'brut', champs: {} };
        PER_SAISIE_IDS.forEach(id => { const e = document.getElementById(id); if (e) data.champs[id] = e.value; });
        data.mois = moisPER;
        localStorage.setItem(PER_SAISIE_KEY, JSON.stringify(data));
        const st = document.getElementById('per-saisie-statut');
        if (st) { st.textContent = '\u2713 enregistr\u00E9'; clearTimeout(sauvegarderSaisiePER._t); sauvegarderSaisiePER._t = setTimeout(() => { st.textContent = ''; }, 1500); }
    } catch (e) { /* navigation privée : on ignore */ }
}

function initSauvegardeSaisiePER() {
    let moisSaved = null;
    try {
        const raw = localStorage.getItem(PER_SAISIE_KEY);
        if (raw) {
            const data = JSON.parse(raw);
            moisSaved = data.mois;
            const radio = document.querySelector('input[name="revenu-mode"][value="' + (data.mode || 'brut') + '"]');
            if (radio) { radio.checked = true; radio.dispatchEvent(new Event('change')); }
            Object.entries(data.champs || {}).forEach(([id, v]) => { const e = document.getElementById(id); if (e && v !== undefined && v !== '') e.value = v; });
            // Ouvre les paramètres avancés s'ils contiennent quelque chose
            const avance = ['plafond-n3-simple','plafond-n2-simple','plafond-n1-simple','plafond-avis-simple','per-deja-verse-simple'].some(id => (data.champs || {})[id]);
            if (avance) document.getElementById('bloc-avance-per')?.classList.remove('hidden');
        }
    } catch (e) { /* saisie corrompue : on repart de zéro */ }
    initMoisPER(moisSaved);
    PER_SAISIE_IDS.forEach(id => { const e = document.getElementById(id); if (e) { e.addEventListener('input', sauvegarderSaisiePER); e.addEventListener('change', sauvegarderSaisiePER); } });
    document.querySelectorAll('input[name="revenu-mode"]').forEach(r => r.addEventListener('change', sauvegarderSaisiePER));
    document.getElementById('btn-effacer-saisie-per')?.addEventListener('click', () => {
        try { localStorage.removeItem(PER_SAISIE_KEY); } catch (e) {}
        PER_SAISIE_IDS.forEach(id => { const e = document.getElementById(id); if (e && e.tagName === 'INPUT') e.value = ''; });
        moisPER = MOIS_LABELS.map(() => ({ ni: '', pas: '', est: false })); renderMoisPER();
        const st = document.getElementById('per-saisie-statut'); if (st) st.textContent = 'saisie effac\u00E9e';
    });
}

// ==========================================
// 📅 Détail mois par mois (mode fiche de paie)
// État : 12 lignes { ni, pas, est } — est = ligne remplie par estimation (mois à venir)
// ==========================================
const MOIS_LABELS = ['Janvier','F\u00E9vrier','Mars','Avril','Mai','Juin','Juillet','Ao\u00FBt','Septembre','Octobre','Novembre','D\u00E9cembre'];
let moisPER = MOIS_LABELS.map(() => ({ ni: '', pas: '', est: false }));
const num = v => parseFloat(String(v ?? '').replace(/\s/g, '').replace(',', '.')) || 0;

function majModeMoisPER() {
    const mode = document.querySelector('input[name="revenu-mode"]:checked')?.value;
    document.getElementById('bloc-mois-per')?.classList.toggle('hidden', mode !== 'fiche');
    if (mode === 'fiche') totauxMoisPER();
}

function renderMoisPER() {
    const tb = document.getElementById('tbody-mois-per');
    if (!tb) return;
    const inp = 'w-full text-right rounded bg-slate-800/70 border px-2 py-1 ';
    tb.innerHTML = moisPER.map((m, i) => {
        const cls = m.est ? 'border-amber-700/50 text-amber-200 italic' : 'border-slate-600 text-white';
        const taux = num(m.ni) > 0 && num(m.pas) > 0 ? (num(m.pas) / num(m.ni) * 100).toFixed(1) + ' %' : '';
        return '<tr><td class="py-1 pr-2 text-xs ' + (m.est ? 'text-amber-300/80' : 'text-slate-300') + '">' + MOIS_LABELS[i] + (m.est ? ' <span class="text-[10px]">(est.)</span>' : '') + '</td>'
            + '<td class="px-2 py-1"><input data-mois="' + i + '" data-k="ni" type="number" step="0.01" min="0" class="' + inp + cls + '" value="' + m.ni + '"></td>'
            + '<td class="px-2 py-1"><input data-mois="' + i + '" data-k="pas" type="number" step="0.01" min="0" class="' + inp + cls + '" value="' + m.pas + '"></td>'
            + '<td class="pl-2 py-1 text-right text-[11px] text-slate-500">' + taux + '</td></tr>';
    }).join('');
    totauxMoisPER();
}

function totauxMoisPER() {
    const t = { rNi: 0, rPas: 0, eNi: 0, ePas: 0 };
    moisPER.forEach(m => { if (m.est) { t.eNi += num(m.ni); t.ePas += num(m.pas); } else { t.rNi += num(m.ni); t.rPas += num(m.pas); } });
    const f = v => v ? formatMontant(v) + ' \u20AC' : '\u2014';
    const set = (id, v) => { const e = document.getElementById(id); if (e) e.textContent = v; };
    set('tot-mois-reel-ni', f(t.rNi)); set('tot-mois-reel-pas', f(t.rPas));
    set('tot-mois-est-ni', f(t.eNi)); set('tot-mois-est-pas', f(t.ePas));
    const ni = t.rNi + t.eNi, pas = t.rPas + t.ePas;
    set('tot-mois-ni', f(ni)); set('tot-mois-pas', f(pas));
    set('tot-mois-taux', ni > 0 && pas > 0 ? (pas / ni * 100).toFixed(1) + ' %' : '');
    // Les totaux alimentent les champs principaux (dès qu'au moins un mois est saisi)
    const modeFiche = document.querySelector('input[name="revenu-mode"]:checked')?.value === 'fiche';
    if (ni > 0 && modeFiche) {
        const a = document.getElementById('salaire-brut-simple'); if (a) a.value = String(Math.round(ni * 100) / 100);
        const b = document.getElementById('pas-cumul-simple'); if (b) b.value = pas > 0 ? String(Math.round(pas * 100) / 100) : '';
    }
}

function initMoisPER(saved) {
    if (Array.isArray(saved) && saved.length === 12) moisPER = saved.map(m => ({ ni: m.ni ?? '', pas: m.pas ?? '', est: !!m.est }));
    renderMoisPER();
    majModeMoisPER();
    if (moisPER.some(m => m.ni !== '' || m.pas !== '')) document.getElementById('tableau-mois-per')?.classList.remove('hidden');
    document.querySelectorAll('input[name="revenu-mode"]').forEach(r => r.addEventListener('change', majModeMoisPER));
    document.getElementById('btn-toggle-mois')?.addEventListener('click', () => document.getElementById('tableau-mois-per')?.classList.toggle('hidden'));
    const tb = document.getElementById('tbody-mois-per');
    tb?.addEventListener('input', e => {
        const i = +e.target.dataset.mois, k = e.target.dataset.k;
        if (isNaN(i) || !k) return;
        moisPER[i][k] = e.target.value;
        if (moisPER[i].est) { moisPER[i].est = false; e.target.closest('tr').querySelectorAll('input').forEach(x => x.className = x.className.replace('border-amber-700/50 text-amber-200 italic', 'border-slate-600 text-white')); }
        totauxMoisPER(); sauvegarderSaisiePER();
    });
    document.getElementById('btn-proj-mois')?.addEventListener('click', () => {
        const ni = num(document.getElementById('proj-ni-mois')?.value), tx = num(document.getElementById('proj-taux-mois')?.value);
        if (!ni) return;
        moisPER.forEach(m => { if (m.ni === '' && m.pas === '') { m.ni = String(ni); m.pas = tx ? String(Math.round(ni * tx) / 100) : ''; m.est = true; } });
        renderMoisPER(); sauvegarderSaisiePER();
    });
    document.getElementById('btn-vider-est-mois')?.addEventListener('click', () => {
        moisPER.forEach(m => { if (m.est) { m.ni = ''; m.pas = ''; m.est = false; } });
        renderMoisPER(); sauvegarderSaisiePER();
    });
}

window.PatrimoineSimulator = PatrimoineSimulator;
window.afficherSynthesePER = afficherSynthesePER;
window.runScenarioPER = runScenarioPER;
window.formatMontant = formatMontant;
window.formatPct = formatPct;

document.addEventListener('DOMContentLoaded', () => {
    console.log('PatrimoineSimulator v5.1 (PASS 2026, IR 2025, fix PASS scope)');
    const btn = document.getElementById('btn-analyser-per');
    if (btn) btn.addEventListener('click', afficherSynthesePER);
    const tgl = document.getElementById('btn-toggle-avance');
    const blc = document.getElementById('bloc-avance-per');
    if (tgl && blc) tgl.addEventListener('click', () => { blc.classList.toggle('hidden'); });
    const btnCible = document.getElementById('btn-cible-impot');
    if (btnCible) btnCible.addEventListener('click', afficherCibleImpot);
    initSauvegardeSaisiePER();

    // Mise à jour dynamique du label selon le mode
    document.querySelectorAll('input[name="cible-mode"]').forEach(radio => {
        radio.addEventListener('change', () => {
            const labelEl = document.getElementById('cible-impot-label');
            const inputEl = document.getElementById('cible-impot');
            if (!labelEl || !inputEl) return;
            if (radio.value === 'economiser') {
                labelEl.textContent = "Économie d'impôt souhaitée (€)";
                inputEl.placeholder = 'Ex : 681';
            } else {
                labelEl.textContent = "Impôt annuel cible (€)";
                inputEl.placeholder = 'Ex : 0';
            }
        });
    });

    // Mise à jour dynamique du label revenu (brut vs net imposable)
    document.querySelectorAll('input[name="revenu-mode"]').forEach(radio => {
        radio.addEventListener('change', () => {
            const labelEl = document.getElementById('revenu-label');
            const helpEl = document.getElementById('revenu-help');
            const inputEl = document.getElementById('salaire-brut-simple');
            if (!labelEl || !inputEl) return;
            if (radio.value === 'fiche') {
                labelEl.textContent = 'Net imposable annuel (fiche de paie)';
                if (helpEl) helpEl.textContent = "Cumul « net imposable » / « net fiscal » de votre dernier bulletin (+ mois restants estimés) — avant abattement 10 %";
                inputEl.placeholder = 'Ex : 70 000';
            } else if (radio.value === 'net') {
                labelEl.textContent = 'Revenu net imposable annuel';
                if (helpEl) helpEl.textContent = "Ligne 'Revenu net imposable' de votre avis d'impôt";
                inputEl.placeholder = 'Ex : 38 000';
            } else {
                labelEl.textContent = 'Salaire brut annuel';
                if (helpEl) helpEl.textContent = 'Brut avant prélèvements sociaux et impôt';
                inputEl.placeholder = 'Ex : 50 000';
            }
        });
    });
});
