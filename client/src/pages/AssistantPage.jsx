import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Sparkles, Send, Plus, Trash2, ArrowRight, ShieldCheck } from 'lucide-react';
import api from '../api/client';
import { Badge, Card, PageHeader, useToast } from '../components/ui';
import { useI18n } from '../i18n';

const QUICK_PROMPTS = [
  'Trouve 10 wedding planners en Tunisie.',
  'Analyse mes cinq meilleurs prospects.',
  'Prépare des messages personnalisés.',
  "Montre-moi les prospects qui n'ont pas répondu.",
  'Prépare trois posts Instagram pour cette semaine.',
  'Génère un concept de Reel de luxe.',
  'Analyse la performance de ma campagne.',
  'Quels prospects dois-je prioriser ?',
];

export default function AssistantPage() {
  const [conversations, setConversations] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [aiStatus, setAiStatus] = useState(null);
  const endRef = useRef(null);
  const toast = useToast();
  const { lang } = useI18n();

  const loadList = async () => {
    try {
      const [cRes, sRes] = await Promise.all([api.get('/ai/conversations'), api.get('/ai/status')]);
      const list = cRes.data.data || [];
      setConversations(list);
      setAiStatus(sRes.data.data);
      if (!activeId && list.length) {
        setActiveId(list[0]._id);
        setMessages(list[0].messages || []);
      }
    } catch (err) {
      toast.error(err.message);
    }
  };

  useEffect(() => {
    loadList();
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  const selectConversation = async (id) => {
    setActiveId(id);
    try {
      const res = await api.get(`/ai/conversations/${id}`);
      setMessages(res.data.data.messages || []);
    } catch (err) {
      toast.error(err.message);
    }
  };

  const newChat = () => {
    setActiveId(null);
    setMessages([]);
  };

  const deleteChat = async (id, e) => {
    e.stopPropagation();
    try {
      await api.delete(`/ai/conversations/${id}`);
      if (activeId === id) newChat();
      loadList();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const sendMessage = async (textToSend) => {
    const text = (textToSend ?? input).trim();
    if (!text || sending) return;
    setSending(true);
    setInput('');
    setMessages((prev) => [...prev, { role: 'user', content: text, createdAt: new Date().toISOString() }]);

    try {
      const res = await api.post('/ai/brain/chat', {
        conversationId: activeId,
        message: text,
        language: lang,
      });
      const convo = res.data.data.conversation;
      setActiveId(convo._id);
      setMessages(convo.messages || []);
      loadList();
    } catch (err) {
      toast.error(err.message);
      setMessages((prev) => prev.slice(0, -1));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Assistant IA — AuraDigital Brain"
        subtitle="Interrogez vos données réelles (prospects, conversations, calendrier, analytics). Toutes les propositions restent des brouillons soumis à validation."
        badge={
          aiStatus && (
            <Badge tone={aiStatus.configured ? 'green' : 'gold'}>
              {aiStatus.configured ? `Groq • ${aiStatus.model}` : 'Mode Démo (template structuré)'}
            </Badge>
          )
        }
        actions={
          <button type="button" onClick={newChat} className="btn-gold">
            <Plus className="w-4 h-4" /> Nouvelle session
          </button>
        }
      />

      <div className="grid lg:grid-cols-4 gap-4 lg:gap-5 min-h-[520px]">
        {/* History Sidebar (horizontal scroll on mobile, vertical column on lg+) */}
        <Card className="lg:col-span-1 flex flex-col max-h-48 lg:max-h-[660px]">
          <p className="text-[11px] uppercase tracking-wider font-semibold text-charcoal-500 mb-2.5">
            Sessions récentes
          </p>
          <div className="flex lg:flex-col gap-2 overflow-x-auto lg:overflow-y-auto no-scrollbar pb-1 lg:pb-0 flex-1">
            {conversations.length === 0 ? (
              <p className="text-xs text-charcoal-400 py-4 text-center">Aucune session enregistrée.</p>
            ) : (
              conversations.map((c) => (
                <div
                  key={c._id}
                  onClick={() => selectConversation(c._id)}
                  className={`shrink-0 w-52 lg:w-auto p-3 rounded-xl border cursor-pointer flex items-start justify-between gap-2 transition ${
                    activeId === c._id
                      ? 'bg-champagne-100/70 border-champagne-400'
                      : 'bg-ivory-50 border-beige-200 hover:border-champagne-300'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-charcoal-900 truncate">{c.title}</p>
                    <p className="text-[10px] text-charcoal-400 mt-1">
                      {c.messages?.length || 0} msg • {new Date(c.lastMessageAt).toLocaleDateString('fr-FR')}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => deleteChat(c._id, e)}
                    className="text-charcoal-400 hover:text-rose-600 p-1"
                    aria-label="Supprimer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
          <div className="pt-3 mt-3 border-t border-beige-200 text-[11px] text-charcoal-500 flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 text-gold-600 shrink-0 mt-0.5" />
            <span>Ne prétend jamais avoir envoyé un DM ou publié sans confirmation API.</span>
          </div>
        </Card>

        {/* Chat Panel */}
        <Card className="lg:col-span-3 flex flex-col h-[68dvh] lg:h-auto lg:max-h-[660px] p-0 overflow-hidden">
          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            {messages.length === 0 ? (
              <div className="py-6 text-center">
                <div className="w-12 h-12 rounded-2xl bg-champagne-100 text-gold-700 mx-auto flex items-center justify-center mb-3">
                  <Sparkles className="w-6 h-6" />
                </div>
                <h2 className="font-display text-2xl font-semibold">Comment puis-je vous accompagner ?</h2>
                <p className="text-xs text-charcoal-500 mt-1 mb-5">
                  Choisissez une commande rapide ou posez votre question en français, anglais, arabe ou darija.
                </p>
                <div className="grid sm:grid-cols-2 gap-2.5 max-w-2xl mx-auto text-start">
                  {QUICK_PROMPTS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => sendMessage(q)}
                      className="p-3 rounded-xl border border-beige-200 bg-ivory-50 hover:border-gold-400 hover:bg-champagne-100/40 text-xs font-medium text-charcoal-800 transition flex items-center justify-between gap-2"
                    >
                      <span>{q}</span>
                      <ArrowRight className="w-3.5 h-3.5 text-gold-600 shrink-0" />
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((m, idx) => (
                <div
                  key={m._id || idx}
                  className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                      m.role === 'user'
                        ? 'bg-charcoal-900 text-ivory-50'
                        : 'bg-ivory-50 border border-beige-200 text-charcoal-900'
                    }`}
                  >
                    {m.role === 'assistant' && (
                      <div className="flex items-center gap-2 mb-1.5">
                        <Sparkles className="w-3.5 h-3.5 text-gold-600" />
                        <span className="text-[10px] uppercase tracking-wider font-semibold text-gold-700">
                          AuraDigital Brain
                        </span>
                        {m.provider && <Badge tone="slate">{m.provider}</Badge>}
                      </div>
                    )}
                    <div>{m.content}</div>
                    {m.suggestedActions?.length > 0 && (
                      <div className="mt-3 pt-2.5 border-t border-beige-200 flex flex-wrap gap-2">
                        {m.suggestedActions.map((act, i) => (
                          <Link
                            key={i}
                            to={act.route || '/dashboard'}
                            className="inline-flex items-center gap-1 text-xs font-medium px-2.5 py-1 rounded-lg bg-champagne-100 text-gold-700 hover:bg-champagne-200 transition"
                          >
                            {act.label} <ArrowRight className="w-3 h-3" />
                          </Link>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ))
            )}
            {sending && (
              <div className="flex justify-start">
                <div className="bg-ivory-50 border border-beige-200 rounded-2xl px-4 py-3 text-xs text-charcoal-500">
                  Analyse de vos données en cours...
                </div>
              </div>
            )}
            <div ref={endRef} />
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendMessage();
            }}
            className="p-4 border-t border-beige-200 bg-ivory-50/70 flex items-center gap-2"
          >
            <input
              type="text"
              className="luxury-input flex-1"
              placeholder="Posez une question sur vos prospects, vos contenus ou vos performances..."
              value={input}
              onChange={(e) => setInput(e.target.value)}
            />
            <button type="submit" disabled={sending || !input.trim()} className="btn-gold px-5">
              <Send className="w-4 h-4" />
            </button>
          </form>
        </Card>
      </div>
    </div>
  );
}
