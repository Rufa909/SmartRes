import asyncio
import logging

from fastapi import FastAPI, HTTPException

from app.config import load_gemini_env
from app.schemas import ChatbotRecommendRequest, ChatbotRecommendResponse, ParseOrderRequest, ParseOrderResponse, UpsellRequest, UpsellResponse
from app.services.chatbot import parse_order_message
from app.services.gemini_chatbot import recommend_with_gemini
from app.services.upsell import suggest_upsell

load_gemini_env()
app = FastAPI(title="SmartRes AI Service", version="0.1.0")
logger = logging.getLogger("uvicorn.error")


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "smartres-ai-service"}


@app.post("/chatbot/parse-order", response_model=ParseOrderResponse)
def parse_order(request: ParseOrderRequest) -> ParseOrderResponse:
    items, confidence = parse_order_message(request.message)
    reply = "Da nhan dien mon trong yeu cau." if items else "Toi chua nhan dien duoc mon, ban co the noi ro hon khong?"

    return ParseOrderResponse(
        intent="create_order" if items else "clarify",
        items=items,
        confidence=confidence,
        reply=reply,
    )


@app.post("/chatbot/recommend", response_model=ChatbotRecommendResponse)
async def chatbot_recommend(request: ChatbotRecommendRequest) -> ChatbotRecommendResponse:
    try:
        return await asyncio.to_thread(recommend_with_gemini, request)
    except Exception as error:
        logger.warning("RAG/Gemini request failed (%s, HTTP %s)", type(error).__name__, getattr(error, "code", "-"))
        raise HTTPException(status_code=503, detail="Chatbot retrieval or generation is unavailable") from None


@app.post("/upsell/suggest", response_model=UpsellResponse)
def upsell(request: UpsellRequest) -> UpsellResponse:
    suggestions, reason = suggest_upsell(request.cart_items)
    return UpsellResponse(suggestions=suggestions, reason=reason)

