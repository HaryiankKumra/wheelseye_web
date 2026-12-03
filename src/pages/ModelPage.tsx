import { useState } from 'react';
import { useStore } from '@/store/useStore';
import { callModel } from '@/lib/model';
import { supabase } from '@/lib/supabase';
import { toast } from 'sonner';
import { Cpu, Send, RefreshCw } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';

export default function ModelPage() {
  const { hrv, skinTemp, session, setModelResult, modelResult, connectionMode } = useStore();
  const [loading, setLoading] = useState(false);
  const [windowS, setWindowS] = useState(30);
  const [autoSend, setAutoSend] = useState(false);

  const sendToModel = async () => {
    setLoading(true);
    const payload = {
      session_id: session.id,
      window_s: windowS,
      features: {
        hr: hrv.meanHR,
        rmssd: hrv.rmssd,
        sdnn: hrv.sdnn,
        pnn50: hrv.pnn50,
        scl: 0,
        skin_temp: skinTemp,
        grip_mean: 0,
        grip_asym: 0,
      },
    };
    
    try {
      const result = await callModel(payload);
      setModelResult({ ...result, ts: Date.now() });
      
      // Log to Supabase
      if (supabase && session.id) {
        await supabase.from('model_calls').insert({
          session_id: session.id,
          request: payload,
          response: result,
          latency_ms: result.latency_ms,
        });
      }
      
      toast.success(`Model: ${result.label} (${result.score}/100)`);
    } catch (err: any) {
      toast.error('Model error: ' + err.message);
    } finally {
      setLoading(false);
    }
  };

  const labelColor = modelResult?.label === 'critical' ? '#ef4444' 
    : modelResult?.label === 'drowsy' ? '#f59e0b' : '#10b981';

  return (
    <div className="p-4 max-w-2xl mx-auto space-y-4">
      <div className="flex items-center gap-3">
        <Cpu size={20} className="text-cockpit-cyan" />
        <h1 className="font-display text-lg text-white uppercase tracking-widest">Fatigue Model</h1>
      </div>
      
      <div className="glass-card rounded-xl p-4 space-y-3">
        <div className="text-xs text-amber-400 bg-amber-500/10 border border-amber-500/20 rounded-lg p-3">
          ⚠ <strong>Stub mode</strong> — The model currently returns synthetic random predictions. 
          Set <code>USE_REAL_MODEL=true</code> in <code>src/lib/model.ts</code> and configure <code>VITE_MODEL_URL</code> in .env to connect a real endpoint.
        </div>
        
        <div className="flex items-center gap-3">
          <div>
            <label className="text-xs text-cockpit-muted block mb-1">Window (seconds)</label>
            <select
              className="bg-cockpit-bg border border-cockpit-border rounded px-2 py-1 text-sm text-white"
              value={windowS} onChange={e => setWindowS(Number(e.target.value))}
            >
              {[10, 15, 30, 60].map(s => <option key={s} value={s}>{s}s</option>)}
            </select>
          </div>
          <label className="flex items-center gap-2 text-sm text-cockpit-muted cursor-pointer">
            <input type="checkbox" checked={autoSend} onChange={e => setAutoSend(e.target.checked)}
              className="accent-cockpit-cyan" />
            Auto-send every 30s
          </label>
        </div>
        
        <button
          onClick={sendToModel}
          disabled={loading || connectionMode === 'disconnected'}
          className="flex items-center gap-2 px-5 py-2.5 bg-cockpit-cyan/10 border border-cockpit-cyan/30 text-cockpit-cyan rounded-lg font-semibold hover:bg-cockpit-cyan/20 transition-all disabled:opacity-40"
        >
          {loading ? <RefreshCw size={16} className="animate-spin" /> : <Send size={16} />}
          {loading ? 'Running inference...' : 'Send Data to Model'}
        </button>
      </div>
      
      {/* Result card */}
      <AnimatePresence>
        {modelResult && (
          <motion.div
            initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
            className="glass-card rounded-xl p-5"
            style={{ borderColor: `${labelColor}33`, boxShadow: `0 0 20px ${labelColor}22` }}
          >
            <div className="flex items-start justify-between">
              <div>
                <p className="text-xs text-cockpit-muted mb-1">Prediction</p>
                <p className="font-display text-3xl font-bold uppercase" style={{ color: labelColor }}>
                  {modelResult.label}
                </p>
                <p className="font-display text-5xl font-black mt-1" style={{ color: labelColor }}>
                  {modelResult.score}<span className="text-xl text-cockpit-muted">/100</span>
                </p>
              </div>
              <div className="text-right space-y-1">
                <p className="text-xs text-cockpit-muted">Confidence</p>
                <p className="font-mono text-lg font-bold text-white">{(modelResult.confidence * 100).toFixed(1)}%</p>
                <p className="text-xs text-cockpit-muted mt-2">Latency</p>
                <p className="font-mono text-sm text-cockpit-muted">{modelResult.latency_ms}ms</p>
              </div>
            </div>
            <p className="text-xs text-cockpit-muted mt-3">{new Date(modelResult.ts).toLocaleTimeString()}</p>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
