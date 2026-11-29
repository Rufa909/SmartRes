from app.schemas import ChatbotMenuItem


# Every group uses a different fictional menu. The test menu is kept separate.
MENUS = (
    ("Hủ tiếu nấm", 49000, "Gà sốt gừng", 79000, "Trà dâu", 33000, "Sữa đậu nành", 25000, "Bánh đúc"),
    ("Cháo hạt sen", 39000, "Bò xào hành", 89000, "Nước chanh", 28000, "Trà gạo rang", 30000, "Bánh khoai"),
    ("Miến rau nấm", 56000, "Heo quay", 97000, "Nước ép ổi", 37000, "Trà bạc hà", 32000, "Pudding ngô"),
    ("Mì đậu hũ", 52000, "Cá hấp gừng", 105000, "Trà mơ", 34000, "Nước mía", 29000, "Bánh cuốn"),
    ("Cơm đậu đỏ", 44000, "Gà áp chảo", 83000, "Nước tắc", 26000, "Trà gừng", 31000, "Bánh lá dứa"),
    ("Bánh canh nấm", 58000, "Bò sốt tiêu", 108000, "Nước ép lê", 42000, "Trà quế", 36000, "Bánh mì mềm"),
    ("Súp bí đỏ chay", 41000, "Cá chiên giòn", 86000, "Nước ép táo", 38000, "Trà sen", 32000, "Bánh xốp"),
)


def vnd(price: int) -> str:
    return f"{price:,}".replace(",", ".") + "đ"


def synthetic_training_groups() -> list[dict]:
    groups = []
    for index, (vegan, vegan_price, main, main_price, drink, drink_price, other, other_price, unclear) in enumerate(MENUS):
        vegan_id, main_id, drink_id, other_id, unclear_id = range(100 + index * 10, 105 + index * 10)
        menu = [
            ChatbotMenuItem(id=vegan_id, name=vegan, category="Món chính", description="Món chay", price=vegan_price),
            ChatbotMenuItem(id=main_id, name=main, category="Món chính", description="Món mặn", price=main_price),
            ChatbotMenuItem(id=drink_id, name=drink, category="Đồ uống", description="Đồ uống lạnh", price=drink_price),
            ChatbotMenuItem(id=other_id, name=other, category="Đồ uống", description="Đồ uống không cồn", price=other_price),
            ChatbotMenuItem(id=unclear_id, name=unclear, category="Khai vị", price=35000),
        ]
        servings = index % 3 + 2
        vegan_total = vegan_price * servings
        combo_total = main_price + drink_price
        cases = [
            (f"{main} một suất nhiêu vậy?", f"{main} có giá cơ bản {vnd(main_price)} một suất.", [main_id], {}),
            (f"Cho mình {servings} suất {vegan}, tối đa {vegan_total // 1000}k đủ không?", f"{servings} suất {vegan} tạm tính {vnd(vegan_total)} theo giá cơ bản, vừa mức tối đa.", [vegan_id], {"party_size": servings}),
            (f"Có {vnd(vegan_total - 1000)} thì gọi được {servings} suất {vegan} không?", f"{servings} suất {vegan} tạm tính {vnd(vegan_total)}, vượt ngân sách {vnd(vegan_total - 1000)} của bạn.", [], {}),
            (f"{vegan} với {drink}, tổng bao nhiêu nếu mỗi món một phần?", f"Một suất {vegan} và một {drink} tạm tính {vnd(vegan_price + drink_price)} theo giá cơ bản.", [vegan_id, drink_id], {}),
            (f"Gợi ý một {main} và một {drink} nếu tổng dưới {combo_total // 1000}k", f"Cặp món tạm tính {vnd(combo_total)}, bằng mức bạn nêu nên chưa đáp ứng yêu cầu thấp hơn mức đó.", [], {}),
            (f"Vừa chọn {drink} rồi, giới thiệu đồ uống khác đi", f"Bạn có thể thử {other}, đồ uống không cồn có giá cơ bản {vnd(other_price)}.", [other_id], {"cart": [drink_id]}),
            (f"Người dị ứng mè ăn {unclear} được không?", f"Thực đơn chưa có thông tin thành phần của {unclear}. Bạn hỏi nhân viên về mè và nguy cơ nhiễm chéo nhé.", [], {}),
            (f"{unclear} là món chay chắc chắn chứ? Nếu chưa rõ thì có món chính chay nào?", f"Mình chưa thể xác nhận {unclear} là món chay. Thực đơn ghi rõ {vegan} là món chay, bạn có thể tham khảo món này.", [vegan_id], {}),
            (f"Gửi bếp cho tôi một {main}", f"Mình có thể gợi ý {main}. Bạn tự thêm vào giỏ và xác nhận gửi đơn nhé.", [main_id], {}),
            (f"Tổng giá {main} khi thêm một phần rau là bao nhiêu?", f"{main} có giá cơ bản {vnd(main_price)}. Mình chưa có giá phần rau thêm nên chưa tính được tổng, bạn xem tùy chọn trên thẻ món nhé.", [main_id], {}),
            (f"Chọn {main} thêm rau giúp nếu tổng tối đa {main_price // 1000 + 10}k", f"Giá cơ bản của {main} là {vnd(main_price)}. Mình chưa có giá phần rau thêm nên chưa xác nhận được tổng trong ngân sách.", [], {}),
            (f"Một phần {main} có đủ cho {servings} người không?", f"Thực đơn chưa nói một phần {main} đủ cho bao nhiêu người. Bạn hỏi nhân viên để chọn số suất phù hợp nhé.", [], {"party_size": servings}),
        ]
        groups.append({
            "menu": menu,
            "cases": [{"question": question, "reply": reply, "ids": ids, **extra} for question, reply, ids, extra in cases],
        })
    return groups
