import 'dart:convert';
import 'dart:math';

import 'package:flutter/foundation.dart';

import 'package:http/http.dart' as http;

String newRequestId() {
  final r = Random.secure();
  final b = List<int>.generate(16, (_) => r.nextInt(256));
  b[6] = (b[6] & 15) | 64;
  b[8] = (b[8] & 63) | 128;
  final s = b.map((v) => v.toRadixString(16).padLeft(2, '0')).join();
  return '${s.substring(0, 8)}-${s.substring(8, 12)}-${s.substring(12, 16)}-${s.substring(16, 20)}-${s.substring(20)}';
}

class StaffApi {
  final http.Client client;
  final String baseUrl;
  String? token;
  Map<String, dynamic>? user;
  StaffApi({http.Client? client, String? baseUrl})
    : client = client ?? http.Client(),
      baseUrl = baseUrl ?? defaultBaseUrl;

  Future<Map<String, dynamic>> login(String username, String password) async {
    try {
      final response = await client
          .post(
            Uri.parse('$baseUrl/api/auth/login'),
            headers: {'Content-Type': 'application/json'},
            body: jsonEncode({'username': username, 'password': password}),
          )
          .timeout(const Duration(seconds: 10));
      final data =
          jsonDecode(utf8.decode(response.bodyBytes)) as Map<String, dynamic>;
      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw StaffApiError(
          data['message'] as String? ?? 'Đăng nhập thất bại.',
        );
      }
      token = data['token'] as String;
      user = data['user'] as Map<String, dynamic>;
      return data;
    } on StaffApiError {
      rethrow;
    } catch (_) {
      throw StaffApiError(
        'Không kết nối được máy chủ. Kiểm tra backend và kết nối thiết bị.',
      );
    }
  }

  static String get defaultBaseUrl {
    const configured = String.fromEnvironment('STAFF_API_URL');
    if (configured.isNotEmpty) return configured;
    return !kIsWeb && defaultTargetPlatform == TargetPlatform.android
        ? 'http://10.0.2.2:4000'
        : 'http://127.0.0.1:4000';
  }

  String resolveMenuImageUrl(String? value) {
    final path = value?.trim() ?? '';
    if (path.isEmpty) return '';
    final imageUri = Uri.tryParse(path);
    if (imageUri != null && imageUri.hasScheme && imageUri.hasAuthority) {
      return imageUri.toString();
    }

    const configuredWebUrl = String.fromEnvironment('CUSTOMER_WEB_URL');
    final webBase = configuredWebUrl.isNotEmpty
        ? Uri.parse(configuredWebUrl)
        : Uri.parse(baseUrl)
              .replace(port: 3000, path: '/', query: null, fragment: null);
    return webBase.resolve(path).toString();
  }

  Future<Map<String, dynamic>> request(
    String path, [
    Map<String, dynamic>? body,
    Duration timeout = const Duration(seconds: 10),
  ]) async {
    try {
      final url = Uri.parse('$baseUrl/api/staff/$path');
      final headers = <String, String>{'Content-Type': 'application/json'};
      if (token != null) headers['Authorization'] = 'Bearer $token';
      final response =
          await (body == null
                  ? client.get(url, headers: headers)
                  : client.post(url, headers: headers, body: jsonEncode(body)))
              .timeout(timeout);
      final data =
          jsonDecode(utf8.decode(response.bodyBytes)) as Map<String, dynamic>;
      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw StaffApiError(data['message'] as String? ?? 'Yêu cầu thất bại.');
      }
      return data;
    } on StaffApiError {
      rethrow;
    } catch (_) {
      throw StaffApiError(
        'Không kết nối được máy chủ. Kiểm tra backend và kết nối thiết bị.',
      );
    }
  }

  Future<Map<String, dynamic>> snapshot() => request('snapshot');
  Future<Map<String, dynamic>> chatbot(
    String message,
    List<int> cartItemIds, {
    int? partySize,
    int? tableId,
    String? tableCode,
    Map<String, dynamic>? context,
  }) => request('chatbot/message', {
    'message': message,
    'cartItemIds': cartItemIds,
    'partySize': ?partySize,
    'tableId': ?tableId,
    'tableCode': ?tableCode,
    'context': ?context,
  }, const Duration(seconds: 50));
  Future<Map<String, dynamic>> managerChatbot(String message) =>
      request('manager-chatbot/message', {'message': message});
  Future<void> acknowledgeServiceRequest(int id) async {
    await request('support-requests/$id/acknowledge', const {});
  }

  Future<Map<String, dynamic>> managedMenu() => request('management/menu');
  Future<String> uploadMenuImage(Uint8List bytes, String contentType) async {
    try {
      final headers = <String, String>{'Content-Type': contentType};
      if (token != null) headers['Authorization'] = 'Bearer $token';
      final response = await client
          .post(
            Uri.parse('$baseUrl/api/staff/management/menu/images'),
            headers: headers,
            body: bytes,
          )
          .timeout(const Duration(seconds: 20));
      final data =
          jsonDecode(utf8.decode(response.bodyBytes)) as Map<String, dynamic>;
      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw StaffApiError(
          data['message'] as String? ?? 'Tải ảnh lên thất bại.',
        );
      }
      return data['imageUrl'] as String;
    } on StaffApiError {
      rethrow;
    } catch (_) {
      throw StaffApiError(
        'Không tải được ảnh lên máy chủ. Kiểm tra kết nối rồi thử lại.',
      );
    }
  }

  Future<Map<String, dynamic>> managedUsers() => request('management/users');
  Future<Map<String, dynamic>> managedPromotions() =>
      request('management/promotions');
  Future<Map<String, dynamic>> savePromotion(
    Map<String, dynamic> body, {
    int? id,
  }) => request(
    id == null ? 'management/promotions' : 'management/promotions/$id',
    body,
  );
  Future<Map<String, dynamic>> togglePromotion(
    int id,
    int version,
    bool isActive,
  ) => request('management/promotions/$id/status', {
    'version': version,
    'isActive': isActive,
  });
  Future<List<Map<String, dynamic>>> invoicePromotions(int tableId) async =>
      ((await request('tables/$tableId/promotions'))['promotions'] as List)
          .cast<Map<String, dynamic>>();
  Future<Map<String, dynamic>> itemTimings({
    String status = '',
    String query = '',
    String? date,
    int offset = 0,
  }) => request(
    'management/item-timings?${Uri(queryParameters: {if (status.isNotEmpty) 'status': status, if (query.trim().isNotEmpty) 'q': query.trim(), 'date': ?date, 'offset': '$offset'}).query}',
  );
  Future<Map<String, dynamic>> saveEmployee(
    Map<String, dynamic> body, {
    int? id,
  }) => request(id == null ? 'management/users' : 'management/users/$id', body);
  Future<Map<String, dynamic>> resetEmployeePassword(
    int id,
    int version,
    String password,
  ) => request('management/users/$id/password', {
    'version': version,
    'password': password,
  });
  Future<Map<String, dynamic>> deleteEmployee(int id, int version) =>
      request('management/users/$id/delete', {'version': version});
  Future<Map<String, dynamic>> managementOverview(
    String from,
    String to,
  ) => request(
    'management/overview?from=${Uri.encodeQueryComponent(from)}&to=${Uri.encodeQueryComponent(to)}',
  );
  Future<Map<String, dynamic>> saveMenuItem(
    Map<String, dynamic> body, {
    int? id,
  }) => request(id == null ? 'management/menu' : 'management/menu/$id', body);
  Future<Map<String, dynamic>> setMenuAvailability(
    int id,
    int version,
    bool available,
  ) => request('management/menu/$id/availability', {
    'version': version,
    'available': available,
  });
  Future<Map<String, dynamic>> saveMenuCategory(
    Map<String, dynamic> body, {
    int? id,
  }) => request(
    id == null ? 'management/categories' : 'management/categories/$id',
    body,
  );
  Future<Map<String, dynamic>> tableDetails(int tableId) =>
      request('tables/$tableId/details');
  Future<void> finishVisit(int tableId) async {
    await request('tables/$tableId/finish-visit', {});
  }

  Future<Map<String, dynamic>> managedDiscountCodes() =>
      request('management/discounts');
  Future<Map<String, dynamic>> saveDiscountCode(
    Map<String, dynamic> body, {
    int? id,
  }) => request(
    id == null ? 'management/discounts' : 'management/discounts/$id',
    body,
  );
  Future<Map<String, dynamic>> toggleDiscountCode(
    int id,
    int version,
    bool active,
  ) => request('management/discounts/$id/status', {
    'version': version,
    'isActive': active,
  });
  Future<Map<String, dynamic>> searchDiscountCode(
    int tableId,
    String code,
  ) async =>
      (await request('tables/$tableId/discount-code/search', {
            'discountCode': code,
          }))['discount']
          as Map<String, dynamic>;
  Future<Map<String, dynamic>> cashier() => request('cashier');
  Future<Map<String, dynamic>> cashierTables() => request('cashier/tables');
  Future<List<Map<String, dynamic>>> cashierMenu() async =>
      ((await request('cashier/menu'))['items'] as List)
          .cast<Map<String, dynamic>>();
  Future<Map<String, dynamic>> saveInvoice(
    int tableId,
    String version,
    List<Map<String, dynamic>> items,
    String reason,
  ) async =>
      (await request('tables/$tableId/invoice', {
            'version': version,
            'items': items,
            'reason': reason,
          }))['invoice']
          as Map<String, dynamic>;
  Future<Map<String, dynamic>> invoiceHistory({
    String query = '',
    int offset = 0,
    bool discountedOnly = false,
  }) => request(
    'cashier/history?q=${Uri.encodeQueryComponent(query)}&offset=$offset${discountedOnly ? '&discounted=true' : ''}',
  );
  Future<Map<String, dynamic>> savedInvoice(int id) async =>
      (await request('cashier/history/$id'))['invoice'] as Map<String, dynamic>;
  Future<Map<String, dynamic>> invoice(int tableId) async =>
      (await request('tables/$tableId/invoice'))['invoice']
          as Map<String, dynamic>;
  Future<Map<String, dynamic>> applyDiscount(
    int tableId,
    String version,
    String mode, {
    num? percentage,
    String? code,
    int? promotionId,
  }) async =>
      (await request('tables/$tableId/discount', {
            'version': version,
            'mode': mode,
            if (mode == 'manual') 'percentage': percentage,
            if (mode == 'voucher' || mode == 'discount_code') 'code': code,
            if (mode == 'promotion') 'promotionId': promotionId,
          }))['invoice']
          as Map<String, dynamic>;
  Future<Map<String, dynamic>> pay(
    int tableId,
    String paymentMethod, {
    List<dynamic>? orderCodes,
    String? version,
    bool confirmUnserved = false,
  }) => request('tables/$tableId/pay', {
    'paymentMethod': paymentMethod,
    'orderCodes': ?orderCodes,
    'version': ?version,
    'confirmUnserved': confirmUnserved,
  });

  Future<Map<String, dynamic>> createSepayPayment(
    int tableId,
    String version, {
    required bool confirmUnserved,
  }) async =>
      (await request('tables/$tableId/sepay', {
            'version': version,
            'confirmUnserved': confirmUnserved,
          }))['payment']
          as Map<String, dynamic>;

  Future<Map<String, dynamic>> sepayStatus(int tableId, String code) =>
      request('tables/$tableId/sepay/$code');

  Future<void> seat(int tableId, int guests) async {
    await request('tables/$tableId/seat', {'guests': guests});
  }

  Future<void> payment(int tableId) async {
    await request('tables/$tableId/request-payment', {});
  }

  Future<void> serve(int itemId) async {
    await request('items/$itemId/serve', {});
  }

  Future<void> kitchenStatus(int itemId, String status) async {
    await request('items/$itemId/kitchen', {'status': status});
  }

  Future<Map<String, dynamic>> order(
    int tableId,
    Map<int, int> cart,
    String requestId,
  ) => request('orders', {
    'tableId': tableId,
    'requestId': requestId,
    'items': cart.entries
        .map((e) => {'menuItemId': e.key, 'quantity': e.value})
        .toList(),
  });
}

class StaffApiError implements Exception {
  final String message;
  StaffApiError(this.message);
  @override
  String toString() => message;
}
