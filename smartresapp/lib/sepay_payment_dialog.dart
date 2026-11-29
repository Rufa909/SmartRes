import 'dart:async';

import 'package:flutter/material.dart';

import 'invoice_document.dart';
import 'staff_api.dart';

class SepayPaymentDialog extends StatefulWidget {
  final StaffApi api;
  final int tableId;
  final Map<String, dynamic> payment;

  const SepayPaymentDialog({
    super.key,
    required this.api,
    required this.tableId,
    required this.payment,
  });

  @override
  State<SepayPaymentDialog> createState() => _SepayPaymentDialogState();
}

class _SepayPaymentDialogState extends State<SepayPaymentDialog> {
  Timer? timer;
  bool checking = false;
  String status = 'pending';
  String? connectionError;

  @override
  void initState() {
    super.initState();
    timer = Timer.periodic(const Duration(seconds: 3), (_) => checkStatus());
  }

  @override
  void dispose() {
    timer?.cancel();
    super.dispose();
  }

  Future<void> checkStatus() async {
    if (checking || status != 'pending') return;
    checking = true;
    try {
      final result = await widget.api.sepayStatus(
        widget.tableId,
        widget.payment['paymentCode'] as String,
      );
      if (!mounted) return;
      final nextStatus = result['status'] as String;
      if (nextStatus != 'pending') timer?.cancel();
      if (nextStatus == 'paid') {
        Navigator.of(context).pop(result['invoice'] as Map<String, dynamic>);
        return;
      }
      setState(() {
        status = nextStatus;
        connectionError = null;
      });
    } catch (_) {
      if (mounted) {
        setState(() {
          connectionError = 'Chưa kết nối được máy chủ. Đang thử kiểm tra lại.';
        });
      }
    } finally {
      checking = false;
    }
  }

  @override
  Widget build(BuildContext context) {
    final payment = widget.payment;
    final message = switch (status) {
      'pending' => connectionError ?? 'Đang chờ SePay xác nhận tiền vào…',
      'expired' => 'QR đã hết hạn. Nếu khách đã chuyển, kiểm tra giao dịch trước khi tạo QR mới.',
      'stale' => 'Hóa đơn đã đổi hoặc đã được chốt. Kiểm tra giao dịch trước khi yêu cầu khách chuyển tiếp.',
      _ => 'Giao dịch cần đối soát. Kiểm tra lịch sử SePay trước khi chốt hóa đơn.',
    };
    return AlertDialog(
      title: const Text('Thanh toán VietQR SePay'),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (status == 'pending') ...[
              Image.network(
                payment['qrUrl'] as String,
                width: 220,
                height: 220,
                semanticLabel: 'Mã VietQR chuyển khoản',
                errorBuilder: (_, _, _) => const Text(
                  'Không tải được ảnh QR. Có thể dùng thông tin chuyển khoản bên dưới.',
                ),
              ),
              const SizedBox(height: 8),
              Text(invoiceMoney(payment['amount'] as num)),
              SelectableText('${payment['bank']} · ${payment['account']}'),
              SelectableText('Nội dung: ${payment['paymentCode']}'),
              Text('Hạn QR: ${invoiceDate(payment['expiresAt'])}'),
              const SizedBox(height: 12),
            ],
            Text(message),
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(context).pop(),
          child: const Text('Đóng'),
        ),
      ],
    );
  }
}
