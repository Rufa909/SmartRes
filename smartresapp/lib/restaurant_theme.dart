import 'package:flutter/material.dart';

const brandBlue = Color(0xFF6398C5);
const brandBlueDark = Color(0xFF3F7199);
// Legacy names map old role screens to the shared blue palette.
const brandOrange = brandBlue;
const brandOrangeDark = brandBlueDark;
const ink = Color(0xFF20252B);
const canvas = Color(0xFFF6F7F9);
ThemeData restaurantTheme() {
  const outline = Color(0xFFE6E8EC);
  const muted = Color(0xFF68717D);
  final scheme =
      ColorScheme.fromSeed(
        seedColor: brandOrange,
        brightness: Brightness.light,
      ).copyWith(
        primary: brandOrangeDark,
        onPrimary: Colors.white,
        secondary: const Color(0xFF176B5B),
        onSecondary: Colors.white,
        primaryContainer: const Color(0xFFE6F0F8),
        onPrimaryContainer: const Color(0xFF294E6C),
        secondaryContainer: const Color(0xFFE7F4EF),
        onSecondaryContainer: const Color(0xFF124D40),
        surface: Colors.white,
        error: const Color(0xFFB42318),
      );
  return ThemeData(
    useMaterial3: true,
    colorScheme: scheme,
    textTheme: ThemeData.light().textTheme.apply(
      bodyColor: ink,
      displayColor: ink,
    ),
    scaffoldBackgroundColor: canvas,
    visualDensity: VisualDensity.standard,
    appBarTheme: const AppBarTheme(
      backgroundColor: canvas,
      foregroundColor: ink,
      surfaceTintColor: Colors.transparent,
      elevation: 0,
      centerTitle: false,
      titleTextStyle: TextStyle(
        fontSize: 20,
        fontWeight: FontWeight.w700,
        color: ink,
      ),
    ),
    cardTheme: CardThemeData(
      color: Colors.white,
      surfaceTintColor: Colors.transparent,
      elevation: 0,
      margin: EdgeInsets.zero,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(20),
        side: const BorderSide(color: outline),
      ),
    ),
    dividerTheme: const DividerThemeData(
      color: outline,
      space: 1,
      thickness: 1,
    ),
    navigationBarTheme: NavigationBarThemeData(
      backgroundColor: Colors.white,
      surfaceTintColor: Colors.transparent,
      indicatorColor: const Color(0xFFE6F0F8),
      labelTextStyle: WidgetStateProperty.resolveWith(
        (states) => TextStyle(
          fontSize: 12,
          fontWeight: states.contains(WidgetState.selected)
              ? FontWeight.w700
              : FontWeight.w500,
          color: states.contains(WidgetState.selected) ? brandOrange : muted,
        ),
      ),
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: Colors.white,
      contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 15),
      labelStyle: const TextStyle(color: muted),
      hintStyle: const TextStyle(color: Color(0xFF929AA5)),
      border: OutlineInputBorder(
        borderRadius: BorderRadius.circular(14),
        borderSide: const BorderSide(color: outline),
      ),
      enabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(14),
        borderSide: const BorderSide(color: outline),
      ),
      focusedBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(14),
        borderSide: const BorderSide(color: brandOrange, width: 1.6),
      ),
      errorBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(14),
        borderSide: const BorderSide(color: Color(0xFFB42318)),
      ),
      focusedErrorBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(14),
        borderSide: const BorderSide(color: Color(0xFFB42318), width: 1.6),
      ),
    ),
    chipTheme: ChipThemeData(
      selectedColor: const Color(0xFFE6F0F8),
      backgroundColor: Colors.white,
      secondarySelectedColor: const Color(0xFFE6F0F8),
      side: const BorderSide(color: outline),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(999)),
      labelStyle: const TextStyle(fontWeight: FontWeight.w600, color: ink),
      secondaryLabelStyle: const TextStyle(
        fontWeight: FontWeight.w600,
        color: ink,
      ),
      padding: const EdgeInsets.symmetric(horizontal: 4),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: ButtonStyle(
        minimumSize: const WidgetStatePropertyAll(Size(48, 48)),
        shape: WidgetStatePropertyAll(
          RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
        ),
        textStyle: const WidgetStatePropertyAll(
          TextStyle(fontWeight: FontWeight.w700),
        ),
        foregroundColor: WidgetStateProperty.resolveWith(
          (states) => states.contains(WidgetState.disabled)
              ? const Color(0xFF69717D)
              : Colors.white,
        ),
        backgroundColor: WidgetStateProperty.resolveWith(
          (states) => states.contains(WidgetState.disabled)
              ? const Color(0xFFE5E7EB)
              : brandOrangeDark,
        ),
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: ButtonStyle(
        minimumSize: const WidgetStatePropertyAll(Size(48, 48)),
        shape: WidgetStatePropertyAll(
          RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
        ),
        side: const WidgetStatePropertyAll(
          BorderSide(color: Color(0xFFB9C0C8)),
        ),
        textStyle: const WidgetStatePropertyAll(
          TextStyle(fontWeight: FontWeight.w600),
        ),
        foregroundColor: WidgetStateProperty.resolveWith(
          (states) => states.contains(WidgetState.disabled)
              ? const Color(0xFF69717D)
              : ink,
        ),
      ),
    ),
    textButtonTheme: TextButtonThemeData(
      style: TextButton.styleFrom(
        minimumSize: const Size(44, 44),
        foregroundColor: brandBlueDark,
        disabledForegroundColor: const Color(0xFF69717D),
        textStyle: const TextStyle(fontWeight: FontWeight.w600),
      ),
    ),
  );
}

String searchText(String value) {
  var text = value.toLowerCase().trim();
  const groups = [
    'àáạảãâầấậẩẫăằắặẳẵ',
    'èéẹẻẽêềếệểễ',
    'ìíịỉĩ',
    'òóọỏõôồốộổỗơờớợởỡ',
    'ùúụủũưừứựửữ',
    'ỳýỵỷỹ',
    'đ',
  ];
  const letters = ['a', 'e', 'i', 'o', 'u', 'y', 'd'];
  for (var i = 0; i < groups.length; i++) {
    for (final char in groups[i].split('')) {
      text = text.replaceAll(char, letters[i]);
    }
  }
  return text
      .replaceAll(RegExp(r'[\u0300-\u036f]'), '')
      .replaceAll(RegExp(r'\s+'), ' ');
}

bool matchesSearch(String value, String query) =>
    searchText(query)
        .split(' ')
        .every((word) => searchText(value).contains(word));
