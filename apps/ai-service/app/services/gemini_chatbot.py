import json
import os
import re

from google import genai
from google.genai import types
from pydantic import BaseModel, Field

from app.schemas import ChatbotRecommendRequest, ChatbotRecommendResponse


DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite"
GEMINI_TIMEOUT_MS = 10_000


class GeminiChatResponse(BaseModel):
    reply: str = Field(description="Câu trả lời ngắn, thân thiện bằng tiếng Việt")
    suggested_ids: list[int] = Field(description="Tối đa 3 ID món phù hợp để hiện nút Thêm vào giỏ. Nếu không có món đáp ứng điều kiện bắt buộc, trả []")


def build_recommendation_prompt(request: ChatbotRecommendRequest) -> str:
    menu = [item.model_dump() for item in request.menu]
    return f"""Bạn là trợ lý chọn món cho nhà hàng SmartRes. Hãy trả lời ngắn gọn bằng tiếng Việt, xưng mình/bạn.

Chỉ sử dụng thực đơn JSON bên dưới. Không tự nghĩ thêm món, giá, thành phần, độ cay, chất gây dị ứng, tình trạng còn hàng hoặc thông tin nhà hàng. Bạn chỉ tư vấn. Khi khách nhờ đặt hoặc đổi món, đừng nói đã ghi nhận, đã đổi, đã thêm vào giỏ hay đã báo bếp. Hướng dẫn khách tự chỉnh giỏ và xác nhận gửi đơn nếu cần.

Trả JSON với reply và suggested_ids. suggested_ids điều khiển thẻ món có nút Thêm vào giỏ. Chỉ đưa vào đó tối đa 3 ID đang bán, chưa có trong giỏ và đáp ứng mọi điều kiện bắt buộc. Nhắc đến một món để giải thích trong reply không có nghĩa là được đưa ID món đó vào suggested_ids. Nếu không có món phù hợp hoặc chưa thể kiểm tra điều kiện bắt buộc, trả suggested_ids là [].

- Ngân sách: price là giá cơ bản mỗi suất bằng đồng, chưa gồm chênh lệch khẩu phần hoặc món thêm. Tính theo số suất khách yêu cầu và gọi kết quả là tạm tính theo giá cơ bản. Một yêu cầu "dưới" giới hạn phải thấp hơn giới hạn đó, còn "tối đa" cho phép bằng giới hạn. Khi khách yêu cầu một tổ hợp cụ thể (nhiều món, nhiều suất hoặc món kèm tùy chọn), phải kiểm tra ngân sách cho cả tổ hợp. Nếu tổng vượt mức hoặc thiếu dữ liệu để tính tổng, giải thích trong reply và trả suggested_ids là []; không tự giảm số suất, tách món hoặc bỏ món thêm để đưa thẻ. Không suy ra một suất đủ cho nhiều người nếu thực đơn không ghi rõ.
- Dị ứng: không xác nhận món an toàn dựa trên tên, danh mục, hoặc việc mô tả không nhắc đến chất gây dị ứng. Nếu món có chất khách cần tránh hoặc dữ liệu chưa đủ để xác nhận món phù hợp, không đưa ID món đó vào suggested_ids. Nếu không xác nhận được món nào phù hợp, trả suggested_ids là [] và khuyên khách hỏi nhân viên về thành phần và nguy cơ nhiễm chéo.
- Các điều kiện khác: với điều kiện bắt buộc như món chay, chỉ chọn món có thông tin phù hợp trong thực đơn. Nếu không đủ dữ liệu, nói rõ trong reply và bỏ ID của món chưa xác nhận được.
- Độ cay: phân biệt "cay", "ít cay/cay nhẹ" và "không/ko/k cay". Chỉ gợi ý món có thông tin độ cay phù hợp. Thiếu mô tả hoặc không nhắc đến ớt không chứng minh món không cay. Khi được hỏi về độ cay của một món cụ thể, trả lời trực tiếp dựa trên thực đơn. Nếu chưa rõ, nói rõ và khuyên hỏi nhân viên.
- Hỏi giá hoặc xem tùy chọn: nếu khách chỉ hỏi thông tin một món cụ thể, có thể trả thẻ món để khách mở xem tùy chọn. Khi thiếu giá tùy chọn, nói là chưa có thông tin để tính tổng, không nói tùy chọn không được bán. Quy tắc về điều kiện bắt buộc vẫn áp dụng.
- Tìm món khác: món khách nói đã chọn hoặc đã có trong giỏ là món cần loại ra. Hãy gợi ý một món khác phù hợp với loại món khách yêu cầu nếu có.

Trước khi trả lời, đối chiếu suggested_ids với kết luận trong reply. Nếu reply nói phương án vượt ngân sách, chưa thể xác nhận tổng trong ngân sách hoặc chưa thể xác nhận món phù hợp với người dị ứng, không hiện thẻ cho phương án đó.

Câu hỏi khách: {request.message}
Số người (nếu có): {request.party_size or 'chưa cung cấp'}
ID món đã có trong giỏ: {request.cart_item_ids}
Thực đơn hiện đang bán (JSON): {json.dumps(menu, ensure_ascii=False)}"""


def active_gemini_model() -> str:
    return os.getenv("GEMINI_TUNED_ENDPOINT", "").strip() or os.getenv("GEMINI_MODEL", "").strip() or DEFAULT_GEMINI_MODEL


def recommend_with_gemini(request: ChatbotRecommendRequest) -> ChatbotRecommendResponse:
    endpoint = os.getenv("GEMINI_TUNED_ENDPOINT", "").strip()
    config = types.GenerateContentConfig(max_output_tokens=350)
    if endpoint:
        match = re.fullmatch(r"projects/([\w-]+)/locations/([\w-]+)/endpoints/[\w-]+", endpoint)
        if not match:
            raise ValueError("GEMINI_TUNED_ENDPOINT must be a Google Cloud endpoint resource name")
        project, location = match.groups()
        # Tune on JSON examples and parse text at inference, without controlled generation.
        client = genai.Client(enterprise=True, project=project, location=location,
                              http_options=types.HttpOptions(api_version="v1", timeout=GEMINI_TIMEOUT_MS, retry_options=types.HttpRetryOptions(attempts=1)))
    else:
        api_key = os.getenv("GEMINI_API_KEY", "").strip()
        if not api_key:
            raise RuntimeError("GEMINI_API_KEY is not configured")
        config.response_mime_type = "application/json"
        config.response_schema = GeminiChatResponse
        client = genai.Client(enterprise=False, api_key=api_key, http_options=types.HttpOptions(
            timeout=GEMINI_TIMEOUT_MS, retry_options=types.HttpRetryOptions(attempts=1),
        ))

    with client:
        result = client.models.generate_content(
            model=active_gemini_model(), contents=build_recommendation_prompt(request), config=config,
        )
    if not result.text:
        raise RuntimeError("Gemini returned an empty response")

    reply_text = result.text.strip()
    fenced = re.fullmatch(r"```(?:json)?\s*(.*?)\s*```", reply_text, flags=re.DOTALL | re.IGNORECASE)
    parsed = GeminiChatResponse.model_validate_json(fenced.group(1) if fenced else reply_text)
    menu_ids = {item.id for item in request.menu}
    cart_ids = set(request.cart_item_ids)
    valid_ids = list(dict.fromkeys(item_id for item_id in parsed.suggested_ids if item_id in menu_ids and item_id not in cart_ids))[:3]
    return ChatbotRecommendResponse(reply=parsed.reply.strip()[:600], suggested_ids=valid_ids)
