import 'package:flutter/material.dart';
import 'package:flutter/foundation.dart';

import 'invoice_document.dart';
import 'invoice_editor.dart';
import 'sepay_payment_dialog.dart';
import 'staff_api.dart';

class InvoiceDialog extends StatefulWidget {
  final StaffApi api;
  final int tableId;
  final Map<String, dynamic>? receipt;
  final Map<String, dynamic>? tableInfo;
  final void Function(Map<String, dynamic>) onPaid;
  final VoidCallback? onUpdated;
  final ValueListenable<bool>? closedExternally;
  const InvoiceDialog({
    super.key,
    required this.api,
    required this.tableId,
    required this.onPaid,
    this.receipt,
    this.tableInfo,
    this.onUpdated,
    this.closedExternally,
  });

  @override
  State<InvoiceDialog> createState() => _InvoiceDialogState();
}

class _InvoiceDialogState extends State<InvoiceDialog> {
  Map<String, dynamic>? invoice;
  String method = 'cash';
  String? error;
  bool busy = false;
  bool sepayEnabled = false;
  final percentage = TextEditingController();
  final voucher = TextEditingController();
  String discountMode = 'manual';
  int? selectedPromotionId;
  String? selectedPromotionName;
  bool discountDirty = false;
  bool discountExpanded = false;
  String? discountInputError;
  Map<String, dynamic>? foundDiscount;

  bool get isClosedExternally => widget.closedExternally?.value == true;

  void updateExternalStatus() => setState(() {});

  Future<void> searchCode() async {
    if (busy) return;
    if (voucher.text.trim().isEmpty) {
      setState(() => discountInputError = 'Vui lòng nhập mã giảm giá.');
      return;
    }
    setState(() {
      busy = true;
      foundDiscount = null;
      discountInputError = null;
    });
    try {
      final result = await widget.api.searchDiscountCode(
        widget.tableId,
        voucher.text.trim(),
      );
      if (mounted) {
        setState(() => foundDiscount = result);
      }
    } catch (e) {
      if (mounted) {
        setState(() => discountInputError = e.toString());
      }
    } finally {
      if (mounted) {
        setState(() => busy = false);
      }
    }
  }

  @override
  void initState() {
    super.initState();
    widget.closedExternally?.addListener(updateExternalStatus);
    invoice = widget.receipt;
    if (invoice != null) syncDiscount(invoice!);
    if (invoice == null) load();
  }

  Future<void> load() async {
    setState(() => error = null);
    try {
      final data = await widget.api.invoice(widget.tableId);
      if (mounted) {
        setState(() {
          invoice = data;
          syncDiscount(data);
        });
      }
    } catch (e) {
      if (mounted) setState(() => error = e.toString());
      widget.onUpdated?.call();
    }
  }

  @override
  void dispose() {
    widget.closedExternally?.removeListener(updateExternalStatus);
    percentage.dispose();
    voucher.dispose();
    super.dispose();
  }

  void syncDiscount(Map<String, dynamic> bill) {
    if (bill.containsKey('sepayEnabled')) {
      sepayEnabled = bill['sepayEnabled'] == true;
    }
    foundDiscount = null;
    discountMode = bill['discountMode'] == 'voucher'
        ? 'discount_code'
        : ['promotion', 'discount_code'].contains(bill['discountMode'])
        ? bill['discountMode'] as String
        : 'manual';
    selectedPromotionId = bill['promotionId'] as int?;
    selectedPromotionName = bill['promotionName'] as String?;
    final value = (bill['discountPercentage'] as num?) ?? 0;
    percentage.text = value == 0 ? '' : value.toString();
    voucher.text =
        bill['discountCode'] as String? ?? bill['voucherCode'] as String? ?? '';
    discountDirty = false;
    discountInputError = null;
  }

  Future<void> choosePromotion() async {
    if (busy) return;
    setState(() {
      busy = true;
      discountInputError = null;
    });
    try {
      final promotions = await widget.api.invoicePromotions(widget.tableId);
      if (!mounted) return;
      if (promotions.isEmpty) {
        setState(
          () => discountInputError =
              'Chưa có chương trình đủ điều kiện cho hóa đơn vào lúc này.',
        );
        return;
      }
      final picked = await showDialog<Map<String, dynamic>>(
        context: context,
        builder: (dialogContext) => AlertDialog(
          title: const Text('Chọn khuyến mãi'),
          content: SizedBox(
            width: 340,
            height: 300,
            child: ListView(
              children: [
                for (final promotion in promotions)
                  ListTile(
                    title: Text(promotion['name'] as String),
                    subtitle: Text(
                      'Giảm ${invoiceMoney(promotion['discountAmount'] as num)}',
                    ),
                    onTap: () => Navigator.pop(dialogContext, promotion),
                  ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(dialogContext),
              child: const Text('Hủy'),
            ),
          ],
        ),
      );
      if (mounted && picked != null) {
        setState(() {
          discountMode = 'promotion';
          selectedPromotionId = picked['id'] as int;
          selectedPromotionName = picked['name'] as String;
          discountDirty = true;
        });
      }
    } catch (e) {
      if (mounted) setState(() => discountInputError = e.toString());
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> applyDiscount({bool clear = false}) async {
    if (busy) return;
    if (!clear &&
        discountMode == 'discount_code' &&
        (foundDiscount == null ||
            foundDiscount!['discountCode'] !=
                voucher.text.trim().toUpperCase())) {
      setState(
        () => discountInputError = 'Tìm kiếm mã hợp lệ trước khi áp dụng.',
      );
      return;
    }
    final value = num.tryParse(percentage.text.trim().replaceAll(',', '.'));
    if (!clear &&
        discountMode == 'manual' &&
        (value == null ||
            !value.isFinite ||
            value < 0 ||
            value > 100 ||
            ((value * 100) - (value * 100).round()).abs() > 0.000001)) {
      setState(
        () => discountInputError =
            'Nhập mức giảm từ 0 đến 100%, tối đa 2 chữ số thập phân.',
      );
      return;
    }
    if (!clear && discountMode == 'promotion' && selectedPromotionId == null) {
      setState(() => discountInputError = 'Chọn chương trình khuyến mãi.');
      return;
    }
    setState(() {
      busy = true;
      discountInputError = null;
    });
    try {
      final updated = await widget.api.applyDiscount(
        widget.tableId,
        invoice!['version'] as String,
        clear
            ? 'none'
            : discountMode == 'discount_code'
            ? (foundDiscount!['kind'] as String? ?? 'discount_code')
            : discountMode,
        percentage: value,
        code: voucher.text.trim(),
        promotionId: selectedPromotionId,
      );
      if (!mounted) return;
      setState(() {
        invoice = updated;
        syncDiscount(updated);
      });
      widget.onUpdated?.call();
    } catch (e) {
      if (mounted) setState(() => discountInputError = e.toString());
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> pay({bool viaSepay = false}) async {
    if (busy || isClosedExternally) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      final latest = await widget.api.invoice(widget.tableId);
      if (!mounted || isClosedExternally) return;
      final changed = latest['version'] != invoice!['version'];
      setState(() {
        invoice = latest;
        syncDiscount(latest);
      });
      if (changed) {
        throw StaffApiError(
          'Hóa đơn đã thay đổi. Vui lòng kiểm tra lại trước khi thanh toán.',
        );
      }
      final unserved = (latest['items'] as List)
          .cast<Map<String, dynamic>>()
          .where((item) => item['status'] != 'served')
          .toList();
      final pending = unserved.length;
      if (pending > 0) {
        final confirmed = await showDialog<bool>(
          context: context,
          builder: (dialogContext) => AlertDialog(
            title: const Text('Xác nhận thanh toán'),
            content: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(
                    'Đơn hàng còn $pending món chưa phục vụ. Bạn có chắc chắn muốn thanh toán ngay không?',
                  ),
                  const SizedBox(height: 16),
                  Text(
                    'Món chưa phục vụ của bàn ${latest['tableCode']}',
                    style: const TextStyle(fontWeight: FontWeight.bold),
                  ),
                  const SizedBox(height: 8),
                  for (final item in unserved)
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 4),
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Expanded(child: Text(item['name'] as String)),
                          const SizedBox(width: 16),
                          Text(
                            '× ${item['quantity']}',
                            style: const TextStyle(fontWeight: FontWeight.bold),
                          ),
                        ],
                      ),
                    ),
                ],
              ),
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(dialogContext, false),
                child: const Text('Hủy'),
              ),
              FilledButton(
                onPressed: () => Navigator.pop(dialogContext, true),
                child: const Text('Xác nhận thanh toán'),
              ),
            ],
          ),
        );
        if (confirmed != true || !mounted || isClosedExternally) return;
      }
      if (viaSepay) {
        final payment = await widget.api.createSepayPayment(
          widget.tableId,
          latest['version'] as String,
          confirmUnserved: pending > 0,
        );
        if (!mounted) return;
        widget.onUpdated?.call();
        final receipt = await showDialog<Map<String, dynamic>>(
          context: context,
          barrierDismissible: false,
          builder: (_) => SepayPaymentDialog(
            api: widget.api,
            tableId: widget.tableId,
            payment: payment,
          ),
        );
        if (mounted && receipt != null) {
          widget.onPaid(receipt);
          if (mounted) setState(() => invoice = receipt);
        }
        return;
      }
      final result = await widget.api.pay(
        widget.tableId,
        method,
        orderCodes: invoice!['orderCodes'] as List<dynamic>,
        version: invoice!['version'] as String?,
        confirmUnserved: pending > 0,
      );
      final receipt = result['invoice'] as Map<String, dynamic>;
      widget.onPaid(receipt);
      if (mounted) setState(() => invoice = receipt);
    } catch (e) {
      if (mounted) setState(() => error = e.toString());
      widget.onUpdated?.call();
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> printReceipt() async {
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await printInvoice(invoice!);
    } catch (_) {
      if (mounted) {
        setState(() => error = 'Không mở được chức năng in. Vui lòng thử lại.');
      }
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> edit() async {
    final updated = await showDialog<Map<String, dynamic>>(
      context: context,
      barrierDismissible: false,
      builder: (_) => InvoiceAddItemsDialog(api: widget.api, invoice: invoice!),
    );
    if (updated == null || !mounted) return;
    setState(() {
      invoice = updated;
      error = null;
    });
    widget.onUpdated?.call();
  }

  Future<void> changeItem(
    Map<String, dynamic> item, {
    int? quantity,
    bool remove = false,
  }) async {
    if (busy || invoice?['paymentStatus'] == 'paid') return;
    final lines = (invoice!['items'] as List)
        .where((line) => !remove || line['id'] != item['id'])
        .map(
          (line) => <String, dynamic>{
            'itemId': line['id'],
            'quantity': line['id'] == item['id'] && quantity != null
                ? quantity
                : line['quantity'],
          },
        )
        .toList();
    if (lines.isEmpty) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      final updated = await widget.api.saveInvoice(
        widget.tableId,
        invoice!['version'] as String,
        lines,
        '${remove ? 'Xóa món' : 'Đổi số lượng'}: ${item['name']}',
      );
      if (!mounted) return;
      setState(() => invoice = updated);
      widget.onUpdated?.call();
    } catch (e) {
      if (mounted) setState(() => error = e.toString());
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Widget discountSection(Map<String, dynamic> bill, bool paid) {
    final savedMode = bill['discountMode'] as String? ?? 'none';
    final amount = (bill['discountAmount'] as num?) ?? 0;
    final percent = (bill['discountPercentage'] as num?) ?? 0;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const SizedBox(height: 16),
        if (!paid)
          OutlinedButton.icon(
            key: const Key('toggle-discount'),
            onPressed: busy
                ? null
                : () => setState(() => discountExpanded = !discountExpanded),
            icon: Icon(
              discountExpanded
                  ? Icons.keyboard_arrow_up_outlined
                  : Icons.local_offer_outlined,
            ),
            label: Text(
              discountExpanded
                  ? 'Thu gọn giảm giá'
                  : savedMode == 'none'
                  ? 'Giảm giá'
                  : 'Giảm giá đã áp dụng',
            ),
          ),
        if (paid || discountExpanded) ...[
          if (!paid) const SizedBox(height: 8),
          const Text('Giảm giá', style: TextStyle(fontWeight: FontWeight.bold)),
          if (!paid) ...[
            const SizedBox(height: 8),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                for (final entry in {
                  'manual': 'Nhập %',
                  'discount_code': 'Mã giảm giá',
                  'promotion': 'Khuyến mãi',
                }.entries)
                  ChoiceChip(
                    label: Text(entry.value),
                    selected: discountMode == entry.key,
                    onSelected: busy
                        ? null
                        : (_) {
                            if (entry.key == 'promotion') {
                              choosePromotion();
                            } else {
                              setState(() {
                                discountMode = entry.key;
                                discountDirty = true;
                                discountInputError = null;
                              });
                            }
                          },
                  ),
              ],
            ),
            const SizedBox(height: 12),
            if (discountMode == 'manual')
              TextField(
                key: const Key('manual-discount'),
                controller: percentage,
                enabled: !busy,
                keyboardType: const TextInputType.numberWithOptions(
                  decimal: true,
                ),
                decoration: const InputDecoration(
                  labelText: 'Phần trăm giảm giá',
                  hintText: 'Ví dụ: 10',
                  suffixText: '%',
                ),
                onChanged: (_) => setState(() => discountDirty = true),
              )
            else if (discountMode == 'discount_code')
              Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  TextField(
                    controller: voucher,
                    enabled: !busy,
                    maxLength: 64,
                    textCapitalization: TextCapitalization.characters,
                    decoration: const InputDecoration(
                      labelText: 'Nhập mã giảm giá',
                    ),
                    onChanged: (_) => setState(() {
                      foundDiscount = null;
                      discountDirty = true;
                      discountInputError = null;
                    }),
                  ),
                  OutlinedButton.icon(
                    onPressed: busy ? null : searchCode,
                    icon: const Icon(Icons.search),
                    label: const Text('Tìm kiếm'),
                  ),
                  if (foundDiscount != null)
                    Card(
                      color: const Color(0xFFEAF6EE),
                      child: Padding(
                        padding: const EdgeInsets.all(12),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              foundDiscount!['discountName'] as String,
                              style: const TextStyle(
                                fontWeight: FontWeight.bold,
                              ),
                            ),
                            Text('Mã: ${foundDiscount!['discountCode']}'),
                            Text(
                              'Mức giảm: ${foundDiscount!['discountType'] == 'percentage' ? '${foundDiscount!['discountPercent']}%' : invoiceMoney(foundDiscount!['fixedAmount'] as num)}',
                            ),
                            Text(
                              'Tiền giảm: ${invoiceMoney(foundDiscount!['discountAmount'] as num)}',
                            ),
                            Text(
                              'Số lượt còn lại: ${foundDiscount!['remainingQuantity'] ?? 'Không giới hạn'}',
                            ),
                          ],
                        ),
                      ),
                    ),
                ],
              )
            else
              OutlinedButton.icon(
                onPressed: busy ? null : choosePromotion,
                icon: const Icon(Icons.local_offer_outlined),
                label: Text(selectedPromotionName ?? 'Chọn chương trình'),
              ),
            if (discountInputError != null)
              Text(
                discountInputError!,
                style: const TextStyle(color: Colors.red),
              ),
            Row(
              children: [
                Expanded(
                  child: OutlinedButton(
                    onPressed: busy ? null : () => applyDiscount(),
                    child: const Text('Áp dụng'),
                  ),
                ),
                if (savedMode != 'none' || discountDirty)
                  TextButton(
                    onPressed: busy
                        ? null
                        : () {
                            if (savedMode != 'none') {
                              applyDiscount(clear: true);
                            } else {
                              setState(() => syncDiscount(bill));
                            }
                          },
                    child: const Text('Bỏ giảm giá'),
                  ),
              ],
            ),
            if (discountDirty)
              const Text(
                'Bấm Áp dụng để lưu mức giảm.',
                style: TextStyle(fontSize: 12, color: Colors.grey),
              ),
          ],
          if (bill['discountError'] != null)
            Text(
              bill['discountError'] as String,
              style: const TextStyle(color: Colors.red),
            ),
          const SizedBox(height: 8),
          Text(
            'Tiền món: ${invoiceMoney((bill['subtotalAmount'] as num?) ?? bill['totalAmount'] as num)}',
          ),
          Text(
            'Giảm giá${savedMode == 'promotion'
                ? ' (${bill['promotionName']})'
                : savedMode == 'discount_code'
                ? ' (${bill['discountName']} · ${bill['discountCode']})'
                : savedMode == 'voucher'
                ? ' (${bill['voucherCode']})'
                : percent > 0
                ? ' ($percent%)'
                : ''}: −${invoiceMoney(amount)}',
          ),
          Text(
            'Cần thanh toán: ${invoiceMoney(bill['totalAmount'] as num)}',
            style: const TextStyle(fontWeight: FontWeight.bold),
          ),
        ],
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final bill = invoice;
    final paid = bill?['paymentStatus'] == 'paid';
    if (isClosedExternally && !paid) {
      return AlertDialog(
        title: Text('Bàn ${widget.tableInfo?['tableCode'] ?? ''}'.trim()),
        content: const Text(
          'Lượt bàn này đã kết thúc. Bạn có thể xem hóa đơn đã thanh toán trong Lịch sử.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('Đóng'),
          ),
        ],
      );
    }
    final pending = (bill?['pendingItems'] as num?)?.toInt() ?? 0;
    return PopScope(
      canPop: !busy,
      child: Dialog(
        insetPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 18),
        backgroundColor: const Color(0xFFF6F8FB),
        surfaceTintColor: Colors.transparent,
        clipBehavior: Clip.antiAlias,
        child: ConstrainedBox(
          constraints: BoxConstraints(
            maxWidth: 520,
            maxHeight: MediaQuery.sizeOf(context).height * .92,
          ),
          child: Column(
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(18, 14, 10, 12),
                child: Row(
                  children: [
                    Container(
                      width: 42,
                      height: 42,
                      decoration: BoxDecoration(
                        color: const Color(0xFFE6F0F8),
                        borderRadius: BorderRadius.circular(14),
                      ),
                      child: const Icon(
                        Icons.receipt_long_rounded,
                        color: Color(0xFF3F7199),
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            'Hóa đơn${(bill?['tableCode'] ?? widget.tableInfo?['tableCode']) == null ? '' : ' · Bàn ${bill?['tableCode'] ?? widget.tableInfo?['tableCode']}'}',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                              fontSize: 19,
                              fontWeight: FontWeight.w800,
                            ),
                          ),
                          Text(
                            paid
                                ? 'Đã thanh toán'
                                : bill == null
                                ? 'Đang tải thông tin'
                                : 'Chưa thanh toán · ${bill['invoiceCode']}',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                              fontSize: 12,
                              color: paid
                                  ? const Color(0xFF176B5B)
                                  : const Color(0xFF68717D),
                              fontWeight: paid ? FontWeight.w700 : null,
                            ),
                          ),
                        ],
                      ),
                    ),
                    IconButton(
                      tooltip: 'Đóng hóa đơn',
                      onPressed: busy ? null : () => Navigator.pop(context),
                      icon: const Icon(Icons.close_rounded),
                    ),
                  ],
                ),
              ),
              const Divider(height: 1),
              Expanded(
                child: SingleChildScrollView(
                  padding: const EdgeInsets.fromLTRB(16, 14, 16, 18),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      if (error != null) ...[
                        Container(
                          padding: const EdgeInsets.all(12),
                          decoration: BoxDecoration(
                            color: const Color(0xFFFFF1EE),
                            borderRadius: BorderRadius.circular(14),
                          ),
                          child: Text(
                            error!,
                            style: const TextStyle(color: Color(0xFF873C33)),
                          ),
                        ),
                        if (bill == null)
                          Align(
                            alignment: Alignment.centerLeft,
                            child: TextButton.icon(
                              onPressed: load,
                              icon: const Icon(Icons.refresh_rounded),
                              label: const Text('Thử tải lại'),
                            ),
                          ),
                        const SizedBox(height: 12),
                      ],
                      if (bill == null && error == null)
                        const SizedBox(
                          height: 180,
                          child: Center(child: CircularProgressIndicator()),
                        ),
                      if (bill != null) ...[
                        invoiceInfoCard(bill, paid),
                        const SizedBox(height: 16),
                        Row(
                          children: [
                            Expanded(
                              child: Text(
                                'Món đã gọi',
                                style: const TextStyle(
                                  fontSize: 17,
                                  fontWeight: FontWeight.w800,
                                ),
                              ),
                            ),
                            Text(
                              '${(bill['items'] as List).length} dòng',
                              style: const TextStyle(
                                fontSize: 12,
                                color: Color(0xFF68717D),
                              ),
                            ),
                          ],
                        ),
                        if (!paid) ...[
                          const SizedBox(height: 8),
                          OutlinedButton.icon(
                            onPressed: busy ? null : edit,
                            icon: const Icon(Icons.add_rounded),
                            label: const Text('Thêm món vào hóa đơn'),
                            style: OutlinedButton.styleFrom(
                              minimumSize: const Size.fromHeight(46),
                            ),
                          ),
                        ],
                        const SizedBox(height: 8),
                        for (final item in (bill['items'] as List))
                          invoiceItemCard(
                            item as Map<String, dynamic>,
                            bill,
                            paid,
                          ),
                        const SizedBox(height: 16),
                        if (paid)
                          Container(
                            padding: const EdgeInsets.all(14),
                            decoration: BoxDecoration(
                              color: const Color(0xFFE7F4EF),
                              borderRadius: BorderRadius.circular(16),
                            ),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  'Phương thức: ${paymentMethods[bill['paymentMethod']] ?? 'Không ghi nhận'}',
                                  style: const TextStyle(
                                    fontWeight: FontWeight.w700,
                                  ),
                                ),
                                if (bill['cashierName'] != null) ...[
                                  const SizedBox(height: 4),
                                  Text('Thu ngân: ${bill['cashierName']}'),
                                ],
                              ],
                            ),
                          )
                        else ...[
                          DropdownButtonFormField<String>(
                            initialValue: method,
                            decoration: const InputDecoration(
                              labelText: 'Phương thức thanh toán',
                              prefixIcon: Icon(Icons.payments_outlined),
                            ),
                            items: paymentMethods.entries
                                .map(
                                  (entry) => DropdownMenuItem(
                                    value: entry.key,
                                    child: Text(entry.value),
                                  ),
                                )
                                .toList(),
                            onChanged: busy
                                ? null
                                : (value) => setState(() => method = value!),
                          ),
                          const SizedBox(height: 12),
                        ],
                        discountSection(bill, paid),
                        if (!paid && pending > 0)
                          Padding(
                            padding: const EdgeInsets.only(top: 12),
                            child: Container(
                              padding: const EdgeInsets.all(12),
                              decoration: BoxDecoration(
                                color: const Color(0xFFFFF4E5),
                                borderRadius: BorderRadius.circular(14),
                              ),
                              child: Text(
                                'Còn $pending món chưa phục vụ. Bạn có thể xác nhận để thanh toán ngay.',
                                style: const TextStyle(
                                  color: Color(0xFF8A5A14),
                                  fontSize: 12,
                                ),
                              ),
                            ),
                          ),
                      ],
                    ],
                  ),
                ),
              ),
              if (bill != null) invoiceFooter(bill, paid),
            ],
          ),
        ),
      ),
    );
  }

  Widget invoiceInfoCard(Map<String, dynamic> bill, bool paid) {
    final table = widget.tableInfo;
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: const Color(0xFFE3EAF0)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const Row(
            children: [
              Icon(
                Icons.storefront_outlined,
                color: Color(0xFF3F7199),
                size: 19,
              ),
              SizedBox(width: 8),
              Text(
                'SmartRes',
                style: TextStyle(fontWeight: FontWeight.w800, fontSize: 15),
              ),
              Spacer(),
              Text(
                'PHIẾU THANH TOÁN',
                style: TextStyle(
                  color: Color(0xFF68717D),
                  fontSize: 10,
                  fontWeight: FontWeight.w700,
                  letterSpacing: .5,
                ),
              ),
            ],
          ),
          const Divider(height: 22),
          invoiceInfoRow('Mã hóa đơn', bill['invoiceCode']?.toString() ?? '—'),
          const SizedBox(height: 7),
          invoiceInfoRow(
            'Bàn',
            '${bill['tableCode']} · ${bill['guests'] ?? table?['guests'] ?? '—'} khách',
          ),
          if (table?['area'] != null) ...[
            const SizedBox(height: 7),
            invoiceInfoRow('Khu vực', table!['area'].toString()),
          ],
          const SizedBox(height: 7),
          invoiceInfoRow(
            'Thời gian',
            '${invoiceDate(bill['issuedAt'])} · GMT+7',
          ),
          const SizedBox(height: 7),
          invoiceInfoRow(
            'Nhận bàn',
            '${invoiceDate(bill['openedAt'])} · GMT+7',
          ),
          const SizedBox(height: 12),
          Align(
            alignment: Alignment.centerLeft,
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
              decoration: BoxDecoration(
                color: paid ? const Color(0xFFE7F4EF) : const Color(0xFFFFF4E5),
                borderRadius: BorderRadius.circular(999),
              ),
              child: Text(
                paid ? 'Đã thanh toán' : 'Chưa thanh toán',
                style: TextStyle(
                  color: paid
                      ? const Color(0xFF176B5B)
                      : const Color(0xFF8A5A14),
                  fontWeight: FontWeight.w700,
                  fontSize: 11,
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget invoiceInfoRow(String label, String value) => Row(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      SizedBox(
        width: 86,
        child: Text(
          label,
          style: const TextStyle(fontSize: 12, color: Color(0xFF68717D)),
        ),
      ),
      Expanded(
        child: Text(
          value,
          style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600),
        ),
      ),
    ],
  );

  Widget invoiceItemCard(
    Map<String, dynamic> item,
    Map<String, dynamic> bill,
    bool paid,
  ) {
    final quantity = (item['quantity'] as num).toInt();
    return Container(
      margin: const EdgeInsets.only(bottom: 9),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(15),
        border: Border.all(color: const Color(0xFFE3EAF0)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(
                child: Text(
                  item['name'] as String,
                  style: const TextStyle(fontWeight: FontWeight.w700),
                ),
              ),
              const SizedBox(width: 8),
              Text(
                invoiceMoney(item['lineTotal'] as num),
                style: const TextStyle(
                  fontWeight: FontWeight.w800,
                  color: Color(0xFF294E6C),
                ),
              ),
            ],
          ),
          const SizedBox(height: 4),
          Row(
            children: [
              Expanded(
                child: Text(
                  '$quantity × ${invoiceMoney(item['unitPrice'] as num)}',
                  style: const TextStyle(
                    fontSize: 12,
                    color: Color(0xFF68717D),
                  ),
                ),
              ),
              if (!paid) ...[
                IconButton(
                  tooltip: 'Giảm ${item['name']}',
                  visualDensity: VisualDensity.compact,
                  constraints: const BoxConstraints.tightFor(
                    width: 36,
                    height: 40,
                  ),
                  padding: EdgeInsets.zero,
                  onPressed: busy || quantity <= 1
                      ? null
                      : () => changeItem(item, quantity: quantity - 1),
                  icon: const Icon(Icons.remove_circle_outline, size: 20),
                ),
                SizedBox(
                  width: 22,
                  child: Text(
                    '$quantity',
                    textAlign: TextAlign.center,
                    style: const TextStyle(fontWeight: FontWeight.bold),
                  ),
                ),
                IconButton(
                  tooltip: 'Tăng ${item['name']}',
                  visualDensity: VisualDensity.compact,
                  constraints: const BoxConstraints.tightFor(
                    width: 36,
                    height: 40,
                  ),
                  padding: EdgeInsets.zero,
                  onPressed: busy || quantity >= 99
                      ? null
                      : () => changeItem(item, quantity: quantity + 1),
                  icon: const Icon(Icons.add_circle_outline, size: 20),
                ),
                IconButton(
                  tooltip: 'Xóa ${item['name']}',
                  visualDensity: VisualDensity.compact,
                  constraints: const BoxConstraints.tightFor(
                    width: 36,
                    height: 40,
                  ),
                  padding: EdgeInsets.zero,
                  onPressed: busy || (bill['items'] as List).length <= 1
                      ? null
                      : () => changeItem(item, remove: true),
                  icon: const Icon(Icons.delete_outline, size: 19),
                  color: const Color(0xFFB42318),
                ),
              ],
            ],
          ),
          if ((item['note'] as String? ?? '').trim().isNotEmpty) ...[
            const Divider(height: 12),
            Text(
              'Ghi chú: ${item['note']}',
              style: const TextStyle(fontSize: 12, color: Color(0xFF68717D)),
            ),
          ],
        ],
      ),
    );
  }

  Widget invoiceFooter(Map<String, dynamic> bill, bool paid) => Container(
    padding: const EdgeInsets.fromLTRB(16, 12, 16, 14),
    decoration: const BoxDecoration(
      color: Colors.white,
      border: Border(top: BorderSide(color: Color(0xFFE3EAF0))),
    ),
    child: Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        Row(
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    paid ? 'ĐÃ THANH TOÁN' : 'CẦN THANH TOÁN',
                    style: const TextStyle(
                      fontSize: 10,
                      letterSpacing: .7,
                      color: Color(0xFF68717D),
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                  const SizedBox(height: 3),
                  Text(
                    'Tổng tiền: ${invoiceMoney(bill['totalAmount'] as num)}',
                    key: const Key('invoice-total'),
                    style: const TextStyle(
                      fontSize: 19,
                      fontWeight: FontWeight.w800,
                      color: Color(0xFF294E6C),
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
        const SizedBox(height: 10),
        LayoutBuilder(
          builder: (context, constraints) {
            final canFitActionsSideBySide = constraints.maxWidth >= 440;
            final actions = <Widget>[];
            if (!paid && sepayEnabled) {
              actions.add(
                OutlinedButton.icon(
                  onPressed:
                      busy || discountDirty || bill['discountError'] != null
                      ? null
                      : () => pay(viaSepay: true),
                  icon: const Icon(Icons.qr_code_2_rounded),
                  label: const Text('VietQR SePay'),
                  style: OutlinedButton.styleFrom(
                    minimumSize: const Size.fromHeight(50),
                  ),
                ),
              );
            }
            if (!paid) {
              actions.add(
                FilledButton.icon(
                  onPressed:
                      busy || discountDirty || bill['discountError'] != null
                      ? null
                      : pay,
                  icon: busy
                      ? const SizedBox(
                          width: 18,
                          height: 18,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        )
                      : const Icon(Icons.payments_outlined),
                  label: Text(busy ? 'Đang xử lý...' : 'Xác nhận thanh toán'),
                  style: FilledButton.styleFrom(
                    minimumSize: const Size.fromHeight(50),
                  ),
                ),
              );
            } else {
              actions.add(
                FilledButton.icon(
                  onPressed: busy ? null : printReceipt,
                  icon: const Icon(Icons.print_outlined),
                  label: Text(busy ? 'Đang mở...' : 'In hóa đơn'),
                  style: FilledButton.styleFrom(
                    minimumSize: const Size.fromHeight(50),
                  ),
                ),
              );
            }
            if (canFitActionsSideBySide && actions.length == 2) {
              return Row(
                children: [
                  Expanded(child: actions[0]),
                  const SizedBox(width: 10),
                  Expanded(child: actions[1]),
                ],
              );
            }
            return Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                for (var index = 0; index < actions.length; index++) ...[
                  if (index > 0) const SizedBox(height: 8),
                  actions[index],
                ],
              ],
            );
          },
        ),
      ],
    ),
  );
}
