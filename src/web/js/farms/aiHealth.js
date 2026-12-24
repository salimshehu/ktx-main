import { escapeHtml } from '../core/dom.js';
import {
  predictAndInterpretFarmHealth,
  generateAIRecommendations,
  estimateFieldYieldFromIndices,
} from '/src/shared/farmHealthAI.js';

export function createAiHealthPanel(hub) {
  function renderAiHealthPrediction(ai, weather = {}) {
    const scoreEl = document.getElementById('ai-health-score');
    const statusEl = document.getElementById('ai-health-status');
    const prevCropsEl = document.getElementById('ai-prev-crops');
    const ndvi14dEl = document.getElementById('ai-ndvi-14d');
    const spectralEl = document.getElementById('ai-spectral-summary');
    const yieldValEl = document.getElementById('ai-yield-val');
    const yieldSubEl = document.getElementById('ai-yield-sub');
    const riskEl = document.getElementById('ai-risk-breakdown');
    const interpEl = document.getElementById('ai-interpretation');
    const prescEl = document.getElementById('ai-prescriptions');
    if (!scoreEl || !ai) return;

    scoreEl.textContent = `${ai.predicted_health_score}/100`;
    statusEl.textContent = ai.predicted_status;
    if (ai.predicted_health_score >= 75) {
      statusEl.style.background = 'rgba(27, 67, 50, 0.12)';
      statusEl.style.color = '#1B4332';
    } else if (ai.predicted_health_score >= 55) {
      statusEl.style.background = 'rgba(184, 93, 59, 0.12)';
      statusEl.style.color = '#B85D3B';
    } else {
      statusEl.style.background = 'rgba(185, 28, 28, 0.12)';
      statusEl.style.color = '#991B1B';
    }

    const prev = (ai.previously_cultivated || []).slice(0, 3).map((c) => `${c.crop} (${c.season})`).join(', ');
    prevCropsEl.textContent = prev ? `Previous: ${prev}` : 'Previous: Baseline satellite zone';
    ndvi14dEl.textContent = `NDVI ${ai.projected_ndvi_14d}`;
    if (ai.spectral_indices) {
      const sourceLabel = ai.spectral_source === 'stac-band-derived'
        ? 'measured from Sentinel-2 bands'
        : ai.spectral_source === 'stac-band-partial'
          ? 'partly measured'
          : 'estimated';
      spectralEl.textContent = `NDVI ${ai.spectral_indices.ndvi} · NDRE ${ai.spectral_indices.ndre} · NDWI ${ai.spectral_indices.ndwi} (${sourceLabel})`;
    }
    const yd =
      ai.yield_detection ||
      estimateFieldYieldFromIndices(
        ai.spectral_indices || {},
        hub.activeFarm?.crop_type || 'Maize',
        hub.activeFarm?.area_hectares || 1,
        ai.projected_ndvi_14d
      );
    if (yieldValEl && yieldSubEl && yd) {
      yieldValEl.textContent = `${yd.estimated_yield_tons_per_ha} t/ha · ${yd.estimated_total_tons} t`;
      yieldSubEl.textContent = `${yd.yield_efficiency_pct}% of ${yd.baseline_potential_tons_per_ha} t/ha · ${yd.yield_grade} · Limit: ${yd.limiting_index}`;
    }
    if (ai.risk_probabilities) {
      riskEl.textContent = `Drought ${ai.risk_probabilities.drought_stress_pct}% · Nutrient ${ai.risk_probabilities.nutrient_stress_pct}% · Pest ${ai.risk_probabilities.pest_disease_pct}%`;
    }
    interpEl.textContent = ai.human_interpretation || 'No interpretation available.';
    if (Array.isArray(ai.actionable_prescriptions) && ai.actionable_prescriptions.length) {
      prescEl.innerHTML = ai.actionable_prescriptions.map((p) => `<li>${escapeHtml(p)}</li>`).join('');
    } else {
      prescEl.innerHTML = '<li>Continue standard monitoring schedule.</li>';
    }

    const rec = ai.ai_recommendations || generateAIRecommendations(ai, {
      weather,
      currentCrop: hub.activeFarm?.crop_type || 'Maize',
      coordinates: hub.activeFarm?.coordinates || [],
      observations: hub.activeObservations,
    });
    const strategyEl = document.getElementById('ai-rec-strategy');
    const fertEl = document.getElementById('ai-fert-decision');
    const waterEl = document.getElementById('ai-water-plan');
    const zonesEl = document.getElementById('ai-attention-zones');
    const actionsEl = document.getElementById('ai-rec-actions');
    const cropsEl = document.getElementById('ai-rec-crops');
    if (strategyEl && rec) {
      strategyEl.textContent = `${rec.overall_strategy} (${String(rec.priority_level || 'medium').toUpperCase()} PRIORITY)`;
    }
    if (fertEl && rec?.fertilizer_decision) {
      const fd = rec.fertilizer_decision;
      const fertColor = fd.apply_fertilizer ? '#B85D3B' : '#1B4332';
      const fertBg = fd.apply_fertilizer ? 'rgba(184, 93, 59, 0.08)' : 'rgba(27, 67, 50, 0.06)';
      fertEl.style.background = fertBg;
      fertEl.style.borderColor = fertColor;
      fertEl.innerHTML = `
        <div style="display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; flex-wrap: wrap;">
          <strong style="font-size: 0.86rem; color: ${fertColor};">${escapeHtml(fd.decision_summary)}</strong>
          <span style="font-family: var(--font-mono); font-size: 0.7rem; font-weight: 600; color: ${fertColor}; text-transform: uppercase;">${escapeHtml(fd.urgency)}</span>
        </div>
        <div style="font-size: 0.82rem; color: var(--ink-primary); margin-top: 0.3rem;"><strong>Easiest Method:</strong> ${escapeHtml(fd.easiest_method)}</div>
        <div style="font-size: 0.78rem; color: var(--ink-secondary); margin-top: 0.25rem;"><strong>Recommended Inputs:</strong> ${(fd.recommended_inputs || []).map((i) => escapeHtml(i)).join(' · ')}</div>
      `;
    }
    if (waterEl && rec?.water_management_plan) {
      const wp = rec.water_management_plan;
      const wColor = wp.condition === 'waterlogging' ? '#991B1B' : wp.condition === 'water_stress' ? '#B85D3B' : '#1B4332';
      const wBg = wp.condition === 'waterlogging' ? 'rgba(153, 27, 27, 0.06)' : wp.condition === 'water_stress' ? 'rgba(184, 93, 59, 0.07)' : 'rgba(27, 67, 50, 0.04)';
      waterEl.style.background = wBg;
      waterEl.style.borderColor = wColor;
      waterEl.innerHTML = `
        <div style="display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; flex-wrap: wrap;">
          <strong style="font-size: 0.85rem; color: ${wColor};">${escapeHtml(wp.summary)}</strong>
          <span style="font-family: var(--font-mono); font-size: 0.7rem; font-weight: 600; color: ${wColor}; text-transform: uppercase;">${escapeHtml(wp.condition.replace('_', ' '))} · ${escapeHtml(wp.severity)}</span>
        </div>
        <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 0.65rem; margin-top: 0.45rem;">
          <div>
            <div style="font-family: var(--font-mono); font-size: 0.7rem; font-weight: 600; color: #1B4332;">MOST ECONOMIC-WISE METHODS</div>
            <ul style="margin: 0.25rem 0 0; padding-left: 1.1rem; font-size: 0.79rem; color: var(--ink-primary); line-height: 1.45;">
              ${(wp.economic_correction_methods || []).map((m) => `<li>${escapeHtml(m)}</li>`).join('')}
            </ul>
          </div>
          <div>
            <div style="font-family: var(--font-mono); font-size: 0.7rem; font-weight: 600; color: #1B4332;">GLOBAL BEST PRACTICES</div>
            <ul style="margin: 0.25rem 0 0; padding-left: 1.1rem; font-size: 0.79rem; color: var(--ink-secondary); line-height: 1.45;">
              ${(wp.global_best_practices || []).map((g) => `<li>${escapeHtml(g)}</li>`).join('')}
            </ul>
          </div>
        </div>
      `;
    }
    if (zonesEl) {
      const zones = rec?.attention_zones || [];
      if (!zones.length) {
        zonesEl.innerHTML = '<div style="font-size: 0.82rem; color: var(--ink-secondary);">No critical stress regions detected inside this farm boundary.</div>';
      } else {
        zonesEl.innerHTML = zones
          .map((z, idx) => {
            const sevColor = z.severity === 'high' ? '#991B1B' : z.severity === 'medium' ? '#B85D3B' : '#1B4332';
            return `
              <div style="padding: 0.6rem 0.75rem; background: var(--bg-primary, #F9F7F2); border-radius: 4px; border: 1px solid rgba(27,67,50,0.14);">
                <div style="display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; flex-wrap: wrap;">
                  <strong style="font-size: 0.86rem; color: var(--ink-primary);">${escapeHtml(z.zone_name)}</strong>
                  <span style="font-family: var(--font-mono); font-size: 0.7rem; font-weight: 600; color: ${sevColor}; text-transform: uppercase;">${escapeHtml(z.issue_type)} · ${escapeHtml(z.severity)}</span>
                </div>
                <div style="font-size: 0.78rem; color: var(--ink-secondary); margin-top: 0.2rem;"><strong>Data Read:</strong> ${escapeHtml(z.data_evidence)} (${z.lat}°, ${z.lng}°)</div>
                <div style="font-size: 0.81rem; color: var(--ink-primary); margin-top: 0.25rem;"><strong>Easiest Effective Method:</strong> ${escapeHtml(z.easiest_effective_method)}</div>
                <div style="font-size: 0.77rem; color: var(--ink-secondary); margin-top: 0.2rem;"><strong>Inputs:</strong> ${(z.input_recommendations || []).map((i) => escapeHtml(i)).join(' · ')}</div>
                <div style="margin-top: 0.45rem;">
                  <button type="button" class="btn-sm" data-nav-zone-idx="${idx}" style="border-color: #1B4332; color: #1B4332; font-weight: 600;">Navigate to Zone &rarr;</button>
                </div>
              </div>
            `;
          })
          .join('');

        zonesEl.querySelectorAll('[data-nav-zone-idx]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const zone = zones[Number(btn.dataset.navZoneIdx)];
            if (!zone) return;
            navigateToAttentionZone(zone);
          });
        });
      }
    }
    if (actionsEl && Array.isArray(rec?.recommended_actions)) {
      actionsEl.innerHTML = rec.recommended_actions
        .map((item) => {
          const badgeColor =
            item.priority === 'high' ? '#991B1B' : item.priority === 'medium' ? '#B85D3B' : '#1B4332';
          return `
            <div style="padding: 0.55rem 0.7rem; background: var(--bg-primary, #F9F7F2); border-radius: 4px; border: 1px solid rgba(27,67,50,0.1);">
              <div style="display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; flex-wrap: wrap;">
                <strong style="font-size: 0.85rem; color: var(--ink-primary);">${escapeHtml(item.category)}: ${escapeHtml(item.title)}</strong>
                <span style="font-family: var(--font-mono); font-size: 0.7rem; font-weight: 600; color: ${badgeColor}; text-transform: uppercase;">${escapeHtml(item.priority)} · ${escapeHtml(item.timing_window)}</span>
              </div>
              <div style="font-size: 0.83rem; color: var(--ink-primary); margin-top: 0.25rem;">${escapeHtml(item.action)}</div>
              <div style="font-size: 0.76rem; color: var(--ink-secondary); margin-top: 0.15rem;">${escapeHtml(item.rationale)}</div>
            </div>
          `;
        })
        .join('');
    }
    if (cropsEl && Array.isArray(rec?.next_cycle_crop_recommendations)) {
      cropsEl.innerHTML = rec.next_cycle_crop_recommendations
        .map(
          (c) => `
          <div style="padding: 0.5rem 0.65rem; background: var(--bg-primary, #F9F7F2); border-radius: 4px; border: 1px solid rgba(27,67,50,0.12);">
            <div style="display: flex; justify-content: space-between; font-weight: 600; font-size: 0.85rem; color: #1B4332;">
              <span>${escapeHtml(c.crop)}</span>
              <span>${c.suitability_score}%</span>
            </div>
            <div style="font-size: 0.75rem; color: var(--ink-secondary); margin-top: 0.2rem; line-height: 1.35;">${escapeHtml(c.reason)}</div>
          </div>
        `
        )
        .join('');
    }
  }

  function navigateToAttentionZone(zone) {
    const navCard = document.getElementById('obs-navigator-card');
    const obsSelect = document.getElementById('obs-select');
    const obsDetailsEl = document.getElementById('obs-nav-details');
    if (obsSelect && zone) {
      let targetId = zone.obs_id;
      if (!targetId) {
        const syntheticId = -1 * (Math.abs(zone.zone_id.split('').reduce((a, c) => a + c.charCodeAt(0), 0)) + 100);
        targetId = syntheticId;
        const syntheticObs = {
          id: syntheticId,
          title: zone.zone_name,
          observation_type: zone.issue_type,
          severity: zone.severity,
          notes: `${zone.easiest_effective_method} | Inputs: ${(zone.input_recommendations || []).join(', ')}`,
          lat: zone.lat,
          lng: zone.lng,
          status: 'open',
        };
        hub.activeObservations = [syntheticObs, ...hub.activeObservations.filter((o) => o.id !== syntheticId)];
        obsSelect.innerHTML = hub.activeObservations
          .map((o) => `<option value="${o.id}">${escapeHtml(o.title)} [${o.status.toUpperCase()}]</option>`)
          .join('');
      }
      obsSelect.value = String(targetId);
      if (!hub.currentWalkerPos && hub.activeFarm?.coordinates?.length) {
        hub.currentWalkerPos = { ...hub.activeFarm.coordinates[0] };
      }
      hub.navigator.updateNavGuidance();
      if (obsDetailsEl) {
        obsDetailsEl.textContent = `${zone.issue_type.toUpperCase()} (${zone.severity}) · Method: ${zone.easiest_effective_method} · Inputs: ${(zone.input_recommendations || []).join(', ')}`;
      }
      navCard?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  return { renderAiHealthPrediction, navigateToAttentionZone };
}
